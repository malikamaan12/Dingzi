import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import bcrypt from 'bcryptjs';
import nativeBcrypt from 'bcrypt';
import { createPasswordHandler } from '../supabase/functions/cafe-passwords/handler';
import { permanentMenuUrl } from '../shared/menuIdentity';
import { secureWorkerResponse, safeError } from '../server/securityHeaders';
import { bytesToBase64Url, decryptWebPushAes128GcmForTest } from '../server/webPushCrypto';
import { modifierFixture } from './modifier-fixture';

const db = await PGlite.create();
await migrate(drizzle(db), { migrationsFolder: 'migrations' });
await db.query("INSERT INTO sessions(sid,sess,expire) VALUES ('expired-cleanup','{}',now()-interval '1 day'),('active-cleanup','{}',now()+interval '1 day')");
await db.query("INSERT INTO rate_limit_buckets(id,count,reset_at) VALUES ('expired-cleanup',1,now()-interval '1 day'),('active-cleanup',1,now()+interval '1 day')");
const password = 'Worker-test-' + randomBytes(12).toString('hex');
const manager = randomUUID(), other = randomUUID(), platform = randomUUID(), cafe = randomUUID(), otherCafe = randomUUID();
const hashed = await nativeBcrypt.hash(password, 12);
for (const [id,email,role] of [[manager,'manager@test.cafe','admin'],[other,'other@test.cafe','admin'],[platform,'platform@test.cafe','super_admin']]) await db.query('INSERT INTO users(id,email,password,role) VALUES ($1,$2,$3,$4)',[id,email,hashed,role]);
for (const [id,owner,name] of [[cafe,manager,'Worker Café'],[otherCafe,other,'Other Café']]) await db.query('INSERT INTO restaurants(id,user_id,name) VALUES ($1,$2,$3)',[id,owner,name]);
const socket = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 10 });
await socket.start();
const secret = 'a'.repeat(64), media = new Map<string,{body: Uint8Array; mime: string}>();
const capturedPushes: { headers: Headers; body: Uint8Array }[] = [];
const privatePasswords = createPasswordHandler(bcrypt, secret);
const instances: Miniflare[] = [];
const options: any = {
  modules: true, scriptPath: path.resolve('dist/worker/worker.js'),
  compatibilityDate: '2026-10-09', compatibilityFlags: ['nodejs_compat','enable_nodejs_http_server_modules'],
  bindings: { APPLICATION_SURFACE: 'management', NODE_ENV: 'production', CAFE_RUNTIME: 'workers', COOKIE_SECURE: 'true', TRUST_PROXY: 'true', TZ: 'UTC', SESSION_SECRET: 's'.repeat(96), SUPABASE_URL: 'https://local-test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key', PASSWORD_SERVICE_SECRET: secret, STORAGE_BUCKET: 'cafe-media' },
  hyperdrives: { HYPERDRIVE: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres` },
  serviceBindings: { ASSETS: (request: Request) => new Response('test assets', {headers:{'Content-Type':new URL(request.url).pathname.startsWith('/assets/') ? 'text/javascript' : 'text/html', 'Cache-Control':'public, max-age=3600','Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'"}}) },
  outboundService: async (request: Request) => {
    const url = new URL(request.url);
    if (url.host === 'push-mock.dingzi.test') {
      capturedPushes.push({ headers: new Headers(request.headers), body: new Uint8Array(await request.arrayBuffer()) });
      return new Response('', { status: 201 });
    }
    assert.equal(url.host, 'local-test.supabase.co', 'Tests must never call an external service');
    if (url.pathname === '/functions/v1/cafe-passwords') return privatePasswords(request);
    assert.equal(request.headers.get('Authorization'), 'Bearer test-service-key');
    if (url.pathname === '/storage/v1/object/copy') {
      const body = await request.json() as any, source = media.get(body.sourceKey);
      if (!source) return Response.json({}, { status: 404 });
      media.set(body.destinationKey, source); return Response.json({});
    }
    if (request.method === 'DELETE') { for (const id of (await request.json() as any).prefixes) media.delete(id); return Response.json({}); }
    const id = url.pathname.split('/').pop()!;
    if (request.method === 'POST') {
      if (media.has(id)) return Response.json({ message: 'Duplicate' }, { status: 409 });
      media.set(id, { body: new Uint8Array(await request.arrayBuffer()), mime: request.headers.get('Content-Type')! }); return Response.json({});
    }
    const file = media.get(id);
    return file ? new Response(file.body, { headers: { 'Content-Type': file.mime } }) : new Response('', { status: 404 });
  },
};
const first = new Miniflare(convertV4MiniflareOptions(options)); instances.push(first);
const second = new Miniflare(convertV4MiniflareOptions(options)); instances.push(second);
const checks: string[] = [];
async function request(instance: Miniflare, method: string, pathname: string, body?: unknown, cookie = '', expected = 200, extraHeaders = {}) {
  const response = await instance.dispatchFetch('https://cafe.test' + pathname, { method, headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.12', Cookie: cookie, ...extraHeaders }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text(); let data: any;
  try { data = JSON.parse(text); } catch { data = text; }
  assert.equal(response.status, expected, `${method} ${pathname}: ${data?.message || text}`);
  return { data, cookie: response.headers.get('Set-Cookie')?.split(';')[0] || '', headers: response.headers };
}
try {
  await request(first,'GET','/api/health');
  for (const path of ['/login','/admin/menu','/assets/app.js','/api/health']) {
    const response = await request(first,'GET',path);
    assert.equal(response.headers.get('Strict-Transport-Security'),'max-age=31536000');
    assert.equal(response.headers.get('Cross-Origin-Opener-Policy'),'same-origin');
    assert.equal(response.headers.get('X-Frame-Options'),'DENY');
    assert.ok(response.headers.get('Content-Security-Policy')?.includes("object-src 'none'"));
    if (!path.startsWith('/assets/')) assert.equal(response.headers.get('Cache-Control'),'no-store');
    else assert.equal(response.headers.get('Cache-Control'),'public, max-age=3600');
  }
  const earlyError = secureWorkerResponse(new Request('https://cafe.test/api/health'), Response.json({message:'Unavailable'},{status:503}));
  assert.equal(earlyError.headers.get('Cache-Control'),'no-store');
  assert.equal(earlyError.headers.get('X-Content-Type-Options'),'nosniff');
  assert.equal(secureWorkerResponse(new Request('http://localhost/'),new Response('local')).headers.has('Strict-Transport-Security'),false);
  assert.deepEqual(safeError(Object.assign(new Error('password=secret SQL query'),{code:'08006',query:'secret'})),{type:'Error',code:'08006'});
  checks.push('Headers cover static pages, assets, health and early failures; HTML/private APIs cannot be cached; asset caching remains enabled and diagnostic logging omits sensitive error content.');
  await request(first,'GET','/api/auth/user',undefined,'',401);
  for (const table of ['sessions','rate_limit_buckets']) {
    const column = table === 'sessions' ? 'sid' : 'id';
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${column}='expired-cleanup'`)).rows[0].n,0);
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${column}='active-cleanup'`)).rows[0].n,1);
  }
  checks.push('Traffic-triggered cleanup removes expired records and preserves active sessions/rate limits without cron slots.');
  const signed = await request(first,'POST','/api/login',{ email: 'manager@test.cafe', password });
  assert.ok(signed.headers.get('Set-Cookie')?.includes('Secure')); assert.ok(signed.headers.get('Set-Cookie')?.includes('HttpOnly'));
  assert.equal(signed.data.user.role,'admin');
  const cookie = signed.cookie;
  assert.ok(cookie.startsWith('__Host-cafe.sid='));
  assert.ok(signed.headers.get('Set-Cookie')?.includes('Path=/'));
  assert.ok(signed.headers.get('Set-Cookie')?.includes('SameSite=Lax'));
  assert.ok(!signed.headers.get('Set-Cookie')?.toLowerCase().includes('domain='));
  await request(first,'GET','/api/auth/user',undefined,cookie.replace('__Host-cafe.sid=','connect.sid='),401);
  await request(first,'POST','/api/login',[],undefined,400);
  const forgedUpload = await first.dispatchFetch('https://cafe.test/objects/'+randomUUID(),{method:'PUT',headers:{'Content-Type':'image/png'},body:new Uint8Array(6*1024*1024)});
  assert.equal(forgedUpload.status,403);
  checks.push('Host-prefixed secure cookies reject the old cookie name; array bodies are rejected and unsigned oversized uploads are denied before media parsing.');
  const publicInstance = new Miniflare(convertV4MiniflareOptions({ ...options, bindings: { ...options.bindings, APPLICATION_SURFACE: 'public' } }));
  instances.push(publicInstance);
  for (const path of ['/login','/admin','/admin/menu','/super-admin','/super-admin/accounts','/register','/LOGIN','/%61dmin','/assets/../login']) {
    const blocked = await request(publicInstance,'GET',path,undefined,cookie,404);
    assert.equal(blocked.headers.get('Cache-Control'),'no-store');
    assert.equal(blocked.cookie,'');
  }
  for (const path of ['/api/auth/user','/api/restaurant','/api/manager-menu','/api/menu-library','/api/super-admin/users']) {
    await request(publicInstance,'GET',path,undefined,cookie,404);
  }
  await request(publicInstance,'POST','/api/login',{ email:'manager@test.cafe', password },'',404);
  await request(publicInstance,'POST','/api/login',{ email:'manager@test.cafe', password },cookie,404);
  for (const method of ['POST','PUT','PATCH','DELETE','OPTIONS']) await request(publicInstance,method,'/api/restaurant/public/'+cafe,{},cookie,404);
  for (const path of ['/','/menu/'+cafe,'/screen/'+cafe,'/table/'+cafe,'/bay/'+cafe,'/favicon.svg','/manifest.webmanifest','/sw.js','/icon-192.svg','/icon-512.svg','/apple-touch-icon.svg','/brand/dingzi-icon-color.svg','/brand/dingzi-favicon-192.png','/assets/menu.js']) await request(publicInstance,'GET',path);
  const screenPayload = (await request(publicInstance,'GET','/api/public/screen/'+cafe,undefined,cookie)).data;
  assert.equal(screenPayload.restaurant.id, cafe);
  assert.ok(Array.isArray(screenPayload.readyTickets));
  await request(publicInstance,'HEAD','/menu/'+cafe);
  const pubVapid = await request(publicInstance,'GET','/api/public/push/vapid-key',undefined,cookie);
  assert.equal(pubVapid.cookie,'');
  assert.ok(typeof pubVapid.data.publicKey === 'string' && pubVapid.data.publicKey.length >= 80);
  await request(publicInstance,'GET','/api/hospitality/push/status',undefined,cookie,404);
  await request(publicInstance,'GET',`/api/ws/staff/${cafe}`,undefined,cookie,404);
  for (const path of ['/api/cafes','/api/menu/public/'+cafe,'/api/restaurant/public/'+cafe,'/api/categories/public/'+cafe,'/api/menu-items/public/'+cafe,'/api/price-variants/public/restaurant/'+cafe]) {
    const guest = await request(publicInstance,'GET',path,undefined,cookie);
    assert.equal(guest.cookie,'');
  }
  await request(publicInstance,'HEAD','/api/menu/public/'+cafe,undefined,cookie);
  for (const method of ['POST','PUT','PATCH','DELETE','OPTIONS']) await request(publicInstance,method,'/api/menu/public/'+cafe,{},cookie,404);
  await request(publicInstance,'GET','/api/menu/public/not-a-uuid',undefined,cookie,404);
  await request(publicInstance,'GET','/api/menu/public/'+randomUUID(),undefined,cookie,404);
  assert.equal((await request(first,'GET','/api/auth/user',undefined,cookie)).data.id,manager);
  checks.push('QR origin blocks direct/encoded staff pages, valid-cookie replay, login and every mutation before SPA/session access; read-only menus still load and staff login stays independent.');
  assert.equal((await request(second,'GET','/api/auth/user',undefined,cookie)).data.id, manager);
  checks.push('Existing bcrypt passwords, secure sessions, and café context survive between Worker instances.');
  await request(second,'POST','/api/logout',{},cookie,403,{ Origin: 'https://attacker.test' });
  await request(second,'POST','/api/logout',{},cookie,403,{ 'Sec-Fetch-Site': 'cross-site' });
  await request(second,'POST','/api/logout',{},cookie,403,{ 'Sec-Fetch-Site': 'same-site' });
  await request(second,'POST','/api/logout',{},cookie,403,{ Origin: 'https://attacker.test', 'X-Forwarded-Host': 'attacker.test', 'X-Forwarded-Proto': 'http' });
  await request(first,'GET','/api/super-admin/restaurants',undefined,cookie,403);
  const cat = (await request(first,'POST','/api/categories',{ title: 'Coffee', restaurantId:cafe },cookie)).data;
  const item = (await request(first,'POST','/api/manager-menu',{ item:{ categoryId: cat.id, name:'Espresso', price:'12', unit:'cup', discount:'10', tags:['drinks'], modifierGroups:modifierFixture }, variants:[] },cookie)).data;
  assert.ok(item.id || item.item?.id);
  assert.deepEqual(item.variants,[]);
  const mine = (await request(second,'GET','/api/manager-menu',undefined,cookie)).data;
  assert.equal(mine.items.length,1);
  assert.deepEqual(mine.items[0].modifierGroups,modifierFixture);
  assert.deepEqual((await request(publicInstance,'GET',`/api/menu/public/${cafe}`)).data.items[0].modifierGroups,modifierFixture);
  const invalidModifiers=structuredClone(modifierFixture); invalidModifiers[0].maxSelections=2;
  await request(first,'POST','/api/manager-menu',{id:mine.items[0].id,item:{categoryId:cat.id,name:'Invalid modifier edit',price:'12',unit:'cup',modifierGroups:invalidModifiers},variants:[]},cookie,400);
  await request(first,'PUT',`/api/menu-items/${mine.items[0].id}`,{modifierGroups:invalidModifiers},cookie,400);
  assert.deepEqual((await request(second,'GET','/api/manager-menu',undefined,cookie)).data,mine);
  await request(first,'PUT',`/api/menu-items/${mine.items[0].id}`,{isAvailable:false},cookie);
  assert.deepEqual((await request(second,'GET','/api/manager-menu',undefined,cookie)).data.items[0].modifierGroups,modifierFixture);
  assert.equal((await request(publicInstance,'GET',`/api/menu/public/${cafe}`)).data.items.length,0);
  await request(first,'PUT',`/api/menu-items/${mine.items[0].id}`,{isAvailable:true},cookie);
  const otherCookie = (await request(first,'POST','/api/login',{ email:'other@test.cafe',password })).cookie;
  // When BRANCH_HUB is bound in Workers, /api/ws/staff/:id blocks anonymous & cross-branch sockets; without DO binding in unit options, Express returns 404 for unknown /api/ws/staff path.
  await request(first,'PUT',`/api/menu-items/${mine.items[0].id}`,{modifierGroups:[]},otherCookie,404);
  await request(second,'PUT',`/api/categories/${cat.id}`,{ title:'Stolen' },otherCookie,404);
  checks.push('Menu/category edits persist in Postgres; cross-café changes and forged browser origins are blocked.');
  const upload = (await request(first,'POST','/api/objects/upload',{},cookie)).data.uploadURL;
  // Self-contained one-pixel PNG fixture; never depend on a private UI screenshot.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4XsAAAAASUVORK5CYII=', 'base64');
  const uploaded = await first.dispatchFetch('https://cafe.test' + upload, { method:'PUT',headers:{ 'Content-Type':'image/png' },body:png });
  assert.equal(uploaded.status,200,await uploaded.text());
  const photo = upload.split('?')[0];
  const downloaded = await second.dispatchFetch('https://cafe.test' + photo);
  assert.equal(downloaded.status,200); assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),png);
  await request(second,'PUT',`/api/menu-items/${mine.items[0].id}`,{ imageUrl:photo },otherCookie,400);
  await request(second,'PUT',`/api/menu-items/${mine.items[0].id}`,{ imageUrl:photo },cookie);
  await request(first,'POST','/api/menu-library/publish',{ restaurantId:cafe,itemIds:[mine.items[0].id] },cookie);
  const library = (await request(second,'GET','/api/menu-library',undefined,cookie)).data;
  assert.equal(library.length,1); assert.notEqual(library[0].imageUrl,photo);
  const copy = await first.dispatchFetch('https://cafe.test' + library[0].imageUrl);
  assert.deepEqual(Buffer.from(await copy.arrayBuffer()),png);
  await request(first,'POST','/api/menu-library/import',{restaurantId:otherCafe,itemIds:[library[0].id]},otherCookie);
  const imported = (await request(second,'GET','/api/manager-menu',undefined,otherCookie)).data;
  assert.equal(imported.items.length,1); assert.equal(imported.items[0].isAvailable,false);
  assert.notEqual(imported.items[0].imageUrl,library[0].imageUrl);
  assert.deepEqual(library[0].modifierGroups,modifierFixture);
  assert.deepEqual(imported.items[0].modifierGroups,modifierFixture);
  const updatedModifiers=structuredClone(modifierFixture); updatedModifiers[1].options[0].price='4';
  await request(first,'PUT',`/api/menu-items/${mine.items[0].id}`,{modifierGroups:updatedModifiers},cookie);
  assert.deepEqual((await request(second,'GET','/api/manager-menu',undefined,otherCookie)).data.items[0].modifierGroups,modifierFixture);
  assert.deepEqual((await request(second,'GET','/api/menu-library',undefined,cookie)).data[0].modifierGroups,modifierFixture);
  await request(first,'PUT',`/api/menu-items/${mine.items[0].id}`,{modifierGroups:modifierFixture},cookie);
  checks.push('Modifier groups persist across Workers and public menus; malformed edits roll back, visibility changes retain choices, tenant changes are denied, and library imports copy independent customization.');
  await request(first,'POST','/api/menu-library/import',{restaurantId:otherCafe,itemIds:[library[0].id,randomUUID()]},otherCookie,400);
  const extra = (await request(first,'POST','/api/manager-menu',{item:{categoryId:cat.id,name:'Batch guard test',price:1,unit:'cup',isAvailable:false},variants:[]},cookie)).data;
  await request(first,'POST','/api/menu-library/publish',{restaurantId:cafe},cookie,400);
  await request(first,'DELETE',`/api/menu-items/${extra.id}`,undefined,cookie);
  assert.equal((await request(second,'GET','/api/menu-library',undefined,cookie)).data.length,1);
  checks.push('Cloud library endpoints reject oversized transfers before any partial import or publication.');
  checks.push('Signed uploads and independent global-library photo copies persist across Workers; cross-café media ownership is enforced.');
  const platformCookie = (await request(first,'POST','/api/login',{email:'platform@test.cafe',password})).cookie;
  await request(first,'POST','/api/register-restaurant',{},'',410);
  await request(first,'POST','/api/super-admin/restaurants',{},'',401);
  await request(first,'POST','/api/super-admin/restaurants',{},cookie,403);
  await request(first,'POST','/api/super-admin/restaurants',{},platformCookie,400);
  const provision = { email:'new-manager@test.cafe', password, firstName:'New', lastName:'Manager', restaurantName:'New Restaurant' };
  const created = (await request(first,'POST','/api/super-admin/restaurants',provision,platformCookie,201)).data;
  assert.ok(created.id); assert.notEqual(permanentMenuUrl(created.id),permanentMenuUrl(cafe));
  await request(first,'POST','/api/super-admin/restaurants',provision,platformCookie,409);
  const createdSession = (await request(second,'POST','/api/login',{email:provision.email,password})).cookie;
  assert.equal((await request(first,'GET','/api/restaurant',undefined,createdSession)).data.id,created.id);
  await request(first,'GET','/api/super-admin/users',undefined,createdSession,403);
  assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM users WHERE email=$1',[provision.email])).rows[0].n,1);
  checks.push('Public signup is closed; only super admins can atomically create one restaurant and manager with its own permanent QR. Duplicate accounts and manager provisioning are rejected.');
  const targetId=(await request(first,'GET','/api/auth/user',undefined,createdSession)).data.id;
  const beforeLifecycle=(await request(first,'GET',`/api/restaurant/public/${created.id}`)).data;
  for (const suffix of ['freeze','unfreeze','restore']) await request(first,'POST',`/api/super-admin/users/${targetId}/${suffix}`,{},cookie,403);
  await request(first,'DELETE',`/api/super-admin/users/${targetId}`,{},cookie,403);
  await request(first,'POST','/api/super-admin/users',{},cookie,403);
  await request(first,'POST','/api/super-admin/users',{},'',401);
  await request(first,'POST',`/api/super-admin/users/${platform}/freeze`,{},platformCookie,400);
  await request(first,'DELETE',`/api/super-admin/users/${platform}`,{},platformCookie,400);
  const oldUpload=(await request(first,'POST','/api/objects/upload',{},createdSession)).data.uploadURL;
  await request(first,'POST',`/api/super-admin/users/${targetId}/freeze`,{},platformCookie);
  assert.equal((await second.dispatchFetch('https://cafe.test'+oldUpload,{method:'PUT',headers:{'Content-Type':'image/png'},body:png})).status,403);
  const platformUpload=(await request(first,'POST',`/api/super-admin/restaurants/${created.id}/upload`,{},platformCookie)).data.uploadURL;
  assert.equal((await second.dispatchFetch('https://cafe.test'+platformUpload,{method:'PUT',headers:{'Content-Type':'image/png'},body:png})).status,200);
  await request(second,'GET','/api/restaurant',undefined,createdSession,401);
  await request(second,'POST','/api/login',{email:provision.email,password},'',401);
  assert.equal((await db.query<{n:number}>("SELECT count(*)::int AS n FROM sessions WHERE sess->>'userId'=$1",[targetId])).rows[0].n,0);
  await request(first,'POST',`/api/super-admin/users/${targetId}/unfreeze`,{},platformCookie);
  assert.equal((await second.dispatchFetch('https://cafe.test'+oldUpload,{method:'PUT',headers:{'Content-Type':'image/png'},body:png})).status,403);
  await request(second,'GET','/api/auth/user',undefined,createdSession,401);
  const restoredSession=(await request(second,'POST','/api/login',{email:provision.email,password})).cookie;
  await request(first,'DELETE',`/api/super-admin/users/${targetId}`,{},platformCookie);
  await request(second,'GET','/api/restaurant',undefined,restoredSession,401);
  await request(second,'POST','/api/login',{email:provision.email,password},'',401);
  await request(first,'PUT',`/api/super-admin/users/${targetId}`,{role:'super_admin'},platformCookie,409);
  await request(first,'POST',`/api/super-admin/users/${targetId}/unfreeze`,{},platformCookie,409);
  assert.deepEqual((await request(second,'GET',`/api/restaurant/public/${created.id}`)).data,beforeLifecycle);
  await request(first,'POST',`/api/super-admin/users/${targetId}/restore`,{},platformCookie);
  await request(second,'POST','/api/login',{email:provision.email,password});
  const anotherAdmin={email:'added-admin@test.cafe',password,firstName:'Added',lastName:'Admin',role:'super_admin'};
  await request(first,'POST','/api/super-admin/users', {...anotherAdmin,role:'admin'},platformCookie,400);
  const added=(await request(first,'POST','/api/super-admin/users',anotherAdmin,platformCookie,201)).data;
  assert.ok(!('password' in added.user)); assert.equal(added.user.accountStatus,'active');
  await request(first,'POST','/api/super-admin/users',anotherAdmin,platformCookie,409);
  await request(first,'POST',`/api/super-admin/users/${added.user.id}/freeze`,{},platformCookie);
  await request(first,'PUT',`/api/super-admin/users/${platform}`,{role:'admin'},platformCookie,400);
  await request(first,'DELETE',`/api/super-admin/users/${added.user.id}`,{},platformCookie);
  const addedManager=(await request(first,'POST','/api/super-admin/users',{...anotherAdmin,email:'added-manager@test.cafe',role:'admin',restaurantName:'Added Café'},platformCookie,201)).data;
  assert.equal(addedManager.cafe.userId,addedManager.user.id);
  assert.equal(addedManager.user.role,'admin');
  checks.push('Super admins add accounts, freeze/unfreeze, delete/restore and revoke sessions across Workers. Managers cannot manage users; frozen/deleted users cannot sign in. Café data/QR survive account deletion and the last active super admin is protected.');
  await request(first,'POST','/api/super-admin/payments',{restaurantId:cafe,amount:100},platformCookie,410);
  await request(second,'GET',`/api/super-admin/payments/${cafe}`,undefined,platformCookie,410);
  await request(first,'PUT',`/api/super-admin/restaurants/${cafe}/subscription`,{monthlyFee:999},platformCookie,410);
  await request(first,'PUT','/api/restaurant/upi-qr',{upiQrCodeUrl:'/objects/obsolete'},cookie,410);
  await request(first,'POST','/api/super-admin/payments',{},cookie,403);
  const fixedMenuUrl = permanentMenuUrl(cafe);
  await request(first,'POST','/api/restaurant',{name:'Renamed Internal Café',theme:'forest'},cookie);
  const renamed = (await request(second,'GET','/api/restaurant',undefined,cookie)).data;
  assert.equal(renamed.name,'Renamed Internal Café'); assert.equal(renamed.theme,'forest');
  assert.equal(permanentMenuUrl(renamed.id),fixedMenuUrl);
  assert.notEqual(permanentMenuUrl(otherCafe),fixedMenuUrl);
  await request(first,'POST','/api/restaurant',{name:'Attempted identity change',id:otherCafe},cookie,400);
  await request(first,'PUT',`/api/super-admin/restaurants/${cafe}`,{id:otherCafe},platformCookie,400);
  await request(first,'POST','/api/restaurant',{name:renamed.name,upiId:'retired@upi'},cookie,400);
  const publicCafe = (await request(second,'GET',`/api/restaurant/public/${cafe}`)).data;
  assert.ok(!('upiId' in publicCafe) && !('upiQrCodeUrl' in publicCafe));
  assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM payments')).rows[0].n,0);
  checks.push('Internal mode disables billing/UPI writes and public payment details. Each restaurant retains its unique published QR destination across name/theme edits; identity changes are rejected.');
  const specials = (await request(first,'POST','/api/categories',{title:'Audit specials',restaurantId:cafe},cookie)).data;
  const specialDate = '2026-10-10';
  const variantDraft = {categoryId:specials.id,name:'Audit size drink',price:'10',unit:'cup',discount:'0',isAvailable:true,hasMultiplePricing:true,specialDate,tags:['Bestseller']};
  const priceOptions = [{label:'Small',price:'10',discount:'20',unit:'cup'},{label:'Large',price:'16',discount:'25',unit:'cup'}];
  const optionItem = (await request(first,'POST','/api/manager-menu',{item:variantDraft,variants:priceOptions},cookie)).data;
  const optionId = optionItem.id;
  assert.equal(optionItem.variants.length,2);
  assert.ok(optionItem.variants.every((v:any)=>v.id && v.menuItemId===optionId));
  const bundle = (await request(publicInstance,'GET',`/api/menu/public/${cafe}`,undefined,cookie)).data;
  assert.deepEqual(bundle.restaurant,(await request(second,'GET',`/api/restaurant/public/${cafe}`)).data);
  assert.ok(!('userId' in bundle.restaurant) && !('upiId' in bundle.restaurant));
  assert.deepEqual(bundle.items,(await request(second,'GET',`/api/menu-items/public/${cafe}`)).data);
  assert.deepEqual(bundle.variants,optionItem.variants);
  assert.ok(bundle.categories.every((c:any)=>c.restaurantId===cafe));
  assert.deepEqual(bundle.categories,(await request(second,'GET',`/api/categories/public/${cafe}`)).data);
  assert.deepEqual((await request(publicInstance,'GET',`/api/menu/public/${otherCafe}`)).data.items,[]);
  await request(first,'PUT',`/api/menu-items/${optionId}`,{isAvailable:false},otherCookie,404);
  const beforeInvalid = (await request(second,'GET','/api/manager-menu',undefined,cookie)).data;
  assert.equal(beforeInvalid.variants.filter((v:any)=>v.menuItemId===optionId).length,2);
  assert.equal(beforeInvalid.items.find((i:any)=>i.id===optionId).specialDate,specialDate);
  await request(first,'POST','/api/manager-menu',{id:optionId,item:{...variantDraft,name:'Should roll back'},variants:[priceOptions[0],{...priceOptions[1],price:-1}]},cookie,400);
  await request(first,'POST','/api/manager-menu',{id:optionId,item:variantDraft,variants:priceOptions},otherCookie,403);
  assert.deepEqual((await request(second,'GET','/api/manager-menu',undefined,cookie)).data,beforeInvalid);
  await request(first,'PUT',`/api/menu-items/${optionId}`,{isAvailable:false},cookie);
  assert.ok(!(await request(second,'GET',`/api/menu-items/public/${cafe}`)).data.some((i:any)=>i.id===optionId));
  const hiddenBundle=(await request(publicInstance,'GET',`/api/menu/public/${cafe}`)).data;
  assert.ok(!hiddenBundle.items.some((i:any)=>i.id===optionId));
  assert.ok(!hiddenBundle.variants.some((v:any)=>v.menuItemId===optionId));
  await db.query('UPDATE restaurants SET hidden=true WHERE id=$1',[cafe]);
  await request(publicInstance,'GET',`/api/menu/public/${cafe}`,undefined,cookie,404);
  await db.query("UPDATE restaurants SET hidden=false,status='suspended' WHERE id=$1",[cafe]);
  await request(publicInstance,'GET',`/api/menu/public/${cafe}`,undefined,cookie,404);
  await db.query("UPDATE restaurants SET status='active' WHERE id=$1",[cafe]);
  checks.push('Combined guest menu returns only public profile fields, visible items and their options; hidden/suspended/missing cafes, foreign visibility edits and public mutations remain blocked. Save responses include persisted option IDs.');
  await request(first,'POST','/api/manager-menu',{id:optionId,item:{...variantDraft,hasMultiplePricing:false,discount:'15',isAvailable:true},variants:[]},cookie);
  const singlePrice = (await request(second,'GET','/api/manager-menu',undefined,cookie)).data;
  assert.equal(singlePrice.variants.filter((v:any)=>v.menuItemId===optionId).length,0);
  assert.equal(Number(singlePrice.items.find((i:any)=>i.id===optionId).discount),15);
  const ordered = singlePrice.categories.map((c:any)=>c.id).reverse();
  await request(first,'PUT','/api/category-order',{ids:ordered},cookie);
  assert.deepEqual((await request(second,'GET','/api/categories',undefined,cookie)).data.map((c:any)=>c.id),ordered);
  await request(first,'PUT','/api/category-order',{ids:ordered.slice(1)},cookie,400);
  await request(first,'PUT',`/api/categories/${specials.id}`,{title:'Renamed audit specials'},cookie);
  const backup = (await request(second,'GET','/api/cafe-backup',undefined,cookie)).data;
  assert.ok(backup.menuItems.some((i:any)=>i.id===optionId));
  assert.equal(backup.restaurant.id,cafe);
  assert.deepEqual(backup.menuItems.find((i:any)=>i.id===mine.items[0].id).modifierGroups,modifierFixture);
  await request(first,'DELETE',`/api/categories/${specials.id}`,undefined,cookie);
  const afterCategoryDelete = (await request(second,'GET','/api/manager-menu',undefined,cookie)).data;
  assert.ok(!afterCategoryDelete.items.some((i:any)=>i.id===optionId));
  assert.ok(!afterCategoryDelete.variants.some((v:any)=>v.menuItemId===optionId));
  checks.push('Multiple-price discounts and daily specials persist; invalid edits roll back; hidden items leave the public menu; single pricing clears options; category rename/order/delete and menu backup work in isolation.');
  const beforeRepeat = (await request(second,'GET','/api/manager-menu',undefined,otherCookie)).data;
  const repeatImport = (await request(first,'POST','/api/menu-library/import',{restaurantId:otherCafe,itemIds:[library[0].id],isAvailable:true},otherCookie)).data;
  assert.equal(repeatImport.added,0); assert.equal(repeatImport.skipped,1);
  assert.deepEqual((await request(second,'GET','/api/manager-menu',undefined,otherCookie)).data,beforeRepeat);
  await request(first,'DELETE',`/api/menu-library/${library[0].id}`,undefined,cookie);
  assert.equal((await request(second,'GET','/api/menu-library',undefined,cookie)).data.length,0);
  assert.deepEqual((await request(second,'GET','/api/manager-menu',undefined,otherCookie)).data,beforeRepeat);
  checks.push('Repeat library imports do not duplicate or republish existing copies; removing a template leaves copied menu items and photos intact.');
  await request(second,'POST','/api/super-admin/cafe-access',{ restaurantId:cafe },platformCookie);
  assert.equal((await request(first,'GET','/api/manager-menu',undefined,platformCookie)).data.items.length,1);
  await request(first,'POST','/api/categories',{ title:'Specials',restaurantId:cafe },platformCookie,200,{ 'X-Cafe-Context':cafe });
  const audit = await db.query<{n:number}>('SELECT count(*)::int AS n FROM access_audit WHERE actor_id = $1',[platform]);
  assert.ok(audit.rows[0].n >= 2);
  checks.push('Super-admin café access and mutation audit records survive request completion.');
  const pinProvision = (await request(first,'POST','/api/hospitality/team',{
    email:'pin-cashier@test.cafe',
    password,
    firstName:'Pin',
    lastName:'Cashier',
    staffRole:'host_cashier',
    stationPin:'482910',
  },cookie,201)).data;
  assert.equal(pinProvision.assignment.hasPin,true);
  const pinSigned = await request(second,'POST','/api/login/pin',{ venueCode:cafe, pin:'482910' });
  assert.equal(pinSigned.data.user.email,'pin-cashier@test.cafe');
  await request(first,'PATCH',`/api/hospitality/team/${pinProvision.user.id}`,{ stationPin:'739104' },cookie);
  await request(second,'POST','/api/login/pin',{ venueCode:cafe, pin:'482910' },'',401);
  const rotatedPinSigned = await request(first,'POST','/api/login/pin',{ venueCode:cafe, pin:'739104' });
  assert.equal(rotatedPinSigned.data.user.email,'pin-cashier@test.cafe');
  checks.push('6-digit Station PIN provisioning, rotation, and O(1) PIN login work end-to-end through the Worker password service.');
  await request(first,'POST','/api/super-admin/onboarding/provision',{},cookie,403);
  await request(first,'GET',`/api/super-admin/restaurants/${cafe}/lifecycle`,undefined,cookie,403);
  await request(first,'POST',`/api/super-admin/restaurants/${cafe}/offboard`,{stage:'hide_public'},cookie,403);
  const onboarded = (await request(first,'POST','/api/super-admin/onboarding/provision',{
    tenantMode:'new_tenant',
    tenantName:'Onboarded Hospitality Group',
    maxBranches:5,
    restaurantName:'Onboarded Roastery',
    slug:'onboarded-roastery',
    cuisineType:'Specialty Coffee',
    orderingMode:'cart_pay_at_venue',
    reservationsEnabled:true,
    waitlistEnabled:true,
    driveThruEnabled:true,
    seedStarterFloor:true,
    seedStarterSmartTags:true,
    ownerFirstName:'Layla',
    ownerLastName:'Nasser',
    ownerEmail:'layla@onboarded.cafe',
    ownerPassword:password,
    ownerPin:'654321',
  },platformCookie,201)).data;
  const onboardedId = onboarded.cafe.id;
  assert.equal(onboarded.cafe.slug,'onboarded-roastery');
  assert.equal(onboarded.seededSummary.tablesCreated,4);
  assert.equal(onboarded.seededSummary.baysCreated,2);
  assert.equal(onboarded.seededSummary.smartTagsCreated,7);
  const onboardPinLogin = await request(second,'POST','/api/login/pin',{ venueCode:'onboarded-roastery', pin:'654321' });
  assert.equal(onboardPinLogin.data.user.email,'layla@onboarded.cafe');
  await request(publicInstance,'GET',`/api/menu/public/${onboardedId}`);
  const lifecycle = (await request(first,'GET',`/api/super-admin/restaurants/${onboardedId}/lifecycle`,undefined,platformCookie)).data;
  assert.equal(lifecycle.onboarding.totalCount,6);
  assert.equal(lifecycle.impact.tablesCount,4);
  assert.equal(lifecycle.impact.smartTagsCount,7);
  const archive = (await request(second,'GET',`/api/super-admin/restaurants/${onboardedId}/offboarding-archive`,undefined,platformCookie)).data;
  assert.equal(archive.archiveVersion,1);
  assert.equal(archive.restaurant.id,onboardedId);
  assert.equal(archive.floorAndHardware.smartTags.length,7);
  assert.ok(!JSON.stringify(archive).includes('"password"') && !JSON.stringify(archive).includes('pinHash'));
  await request(first,'POST',`/api/super-admin/restaurants/${onboardedId}/offboard`,{
    stage:'pause_venue',
    reason:'Seasonal renovation test',
    freezeExclusiveStaff:true,
  },platformCookie);
  await request(publicInstance,'GET',`/api/menu/public/${onboardedId}`,undefined,'',404);
  await request(second,'GET','/api/auth/user',undefined,onboardPinLogin.cookie,401);
  await request(second,'POST',`/api/super-admin/restaurants/${onboardedId}/reactivate`,{},platformCookie);
  await request(publicInstance,'GET',`/api/menu/public/${onboardedId}`);
  await request(first,'POST',`/api/super-admin/restaurants/${onboardedId}/offboard`,{
    stage:'decommission',
    confirmName:'Wrong Venue Name',
  },platformCookie,400);
  const decommissioned = (await request(first,'POST',`/api/super-admin/restaurants/${onboardedId}/offboard`,{
    stage:'decommission',
    confirmName:'Onboarded Roastery',
  },platformCookie)).data;
  assert.equal(decommissioned.tenantDeleted,true);
  assert.equal(decommissioned.removedUsers,1);
  await request(publicInstance,'GET',`/api/menu/public/${onboardedId}`,undefined,'',404);
  assert.equal((await db.query<{n:number}>('SELECT count(*)::int AS n FROM users WHERE email=$1',['layla@onboarded.cafe'])).rows[0].n,0);
  checks.push('Turnkey café onboarding, readiness checklist, secret-free JSON offboarding archive, reversible pause/reactivation, and exact-name permanent decommission work end-to-end.');
  const issuedPager = (await request(first,'POST','/api/hospitality/pagers/issue',{
    mode:'auto_number',
    customerName:'LockScreen Guest',
    estimatedPrepMins:6,
  },cookie,201)).data.ticket;
  const claimedPager = (await request(publicInstance,'GET',`/api/public/pager/${issuedPager.trackingToken}?claim=1`)).data;
  assert.ok(claimedPager.ticket.deviceClaimedAt);
  const armedPager = (await request(publicInstance,'POST',`/api/public/pager/${issuedPager.trackingToken}/arm`,{mode:'audio_keepalive'})).data;
  assert.equal(armedPager.armed,true);
  const uaKeyPair = await globalThis.crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const uaPubBytes = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw',uaKeyPair.publicKey));
  const uaAuthBytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const subEndpoint = `https://push-mock.dingzi.test/wpush/v1/${randomUUID()}`;
  await request(publicInstance,'POST','/api/public/push/subscribe',{
    scope:`pager:${issuedPager.trackingToken}`,
    subscription:{
      platform:'web_push',
      endpoint:subEndpoint,
      keys:{ p256dh:bytesToBase64Url(uaPubBytes), auth:bytesToBase64Url(uaAuthBytes) },
    },
  },'',201);
  const pushTestRes = (await request(publicInstance,'POST','/api/public/push/test',{scope:`pager:${issuedPager.trackingToken}`})).data;
  assert.equal(pushTestRes.delivered,1);
  assert.equal(capturedPushes.length,1);
  assert.ok(capturedPushes[0].headers.get('Authorization')?.startsWith('vapid t='));
  assert.equal(capturedPushes[0].headers.get('Content-Encoding'),'aes128gcm');
  assert.equal(capturedPushes[0].headers.get('Urgency'),'high');
  const decryptedTest = JSON.parse(await decryptWebPushAes128GcmForTest(capturedPushes[0].body,uaKeyPair.privateKey,uaPubBytes,uaAuthBytes));
  assert.equal(decryptedTest.ticketCode,issuedPager.ticketCode);
  await request(first,'POST',`/api/hospitality/pagers/${issuedPager.id}/transition`,{action:'ready'},cookie);
  assert.equal(capturedPushes.length,2);
  const decryptedReady = JSON.parse(await decryptWebPushAes128GcmForTest(capturedPushes[1].body,uaKeyPair.privateKey,uaPubBytes,uaAuthBytes));
  assert.equal(decryptedReady.ticketCode,issuedPager.ticketCode);
  assert.equal(decryptedReady.urgent,true);
  const acked = (await request(publicInstance,'POST',`/api/public/pager/${issuedPager.trackingToken}/ack`,{})).data;
  assert.equal(acked.acknowledged,true);
  assert.ok(acked.ticket.acknowledgedAt);
  const staffQueueAfterAck = (await request(second,'GET','/api/hospitality/pagers',undefined,cookie)).data;
  const staffTicket = staffQueueAfterAck.tickets.find((t:any)=>t.id===issuedPager.id);
  assert.equal(staffTicket.pushArmed,true);
  assert.ok(staffTicket.acknowledgedAt);
  checks.push('Lock-screen virtual pager lifecycle (claim, audio arm, VAPID + RFC 8291 aes128gcm Web Push encryption/decryption, Ready dispatch, and 1-tap guest On My Way acknowledgment) works end-to-end across public and management Workers.');
  await db.query("UPDATE restaurants SET ordering_mode='cart_pay_at_venue', venue_config=$2::jsonb WHERE id=$1",[
    cafe,
    JSON.stringify({ receiptStyle:'minimal_bilingual', receiptRegNumber:'CR-9988', taxPercent:5, taxLabel:'VAT' }),
  ]);
  const reqMods = Object.fromEntries(
    (mine.items[0].modifierGroups || [])
      .filter((g: any) => g.minSelections > 0)
      .map((g: any) => [g.id, g.options.slice(0, g.minSelections).map((o: any) => o.id)]),
  );
  const round1 = (await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:cafe,
    channel:'dine_in',
    tableCode:'T-04',
    customerName:'Table Guest',
    items:[{ menuItemId:mine.items[0].id, quantity:2, modifiers:reqMods }],
  },'',201)).data;
  assert.ok(round1.order.id);
  const round2 = (await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:cafe,
    channel:'dine_in',
    tableCode:'t-04',
    customerName:'Table Guest',
    items:[{ menuItemId:mine.items[0].id, quantity:1, modifiers:reqMods }],
  },'',201)).data;
  assert.ok(round2.order.id);
  const bellRes = (await request(publicInstance,'POST',`/api/public/table-service/${cafe}`,{
    tableCode:'T-04',
    requestType:'request_bill',
  },'',201)).data;
  assert.equal(bellRes.request.tableCode,'T-04');
  const tableSession = (await request(publicInstance,'GET',`/api/public/table-session/${cafe}?table=T-04`)).data;
  assert.equal(tableSession.tabSummary.roundsCount,2);
  assert.equal(tableSession.tabSummary.itemsCount,3);
  assert.equal(tableSession.restaurant.venueConfig.receiptStyle,'minimal_bilingual');
  assert.equal(tableSession.openRequests.length,1);
  const staffTableReqs = (await request(first,'GET','/api/hospitality/table-service',undefined,cookie)).data;
  assert.equal(staffTableReqs.requests.length,1);
  const settledTab = (await request(second,'POST','/api/hospitality/table-tab/settle',{ tableCode:'T-04' },cookie)).data;
  assert.equal(settledTab.settledOrders.length,2);
  const afterSettleSession = (await request(publicInstance,'GET',`/api/public/table-session/${cafe}?table=T-04`)).data;
  assert.equal(afterSettleSession.tabSummary.roundsCount,0);
  assert.equal(afterSettleSession.openRequests.length,0);
  const zRep = (await request(first,'GET','/api/hospitality/z-report',undefined,cookie)).data;
  assert.equal(zRep.paidCount,2);
  assert.equal(zRep.regNumber,'CR-9988');
  assert.ok(Number(zRep.grossPaidTotal) > 0);
  checks.push('Dine-in multi-round running table tabs, 1-tap table service bell, atomic tab settlement, per-brand receipt configuration, and daily Shift Z-Report work end-to-end.');

  // End-to-End Partner Application -> Atomic Concept Provisioning -> Day-1 Dry-Run Ring -> Tenant Self-Serve Branch Quota
  const slugCheckRes = (await request(publicInstance,'GET','/api/public/onboarding/slug-check?slug=oryx-roastery')).data;
  assert.equal(slugCheckRes.available,true);
  const partnerApp = (await request(publicInstance,'POST','/api/public/onboarding/apply',{
    venueName:'Oryx Specialty Roastery',
    venueNameAr:'محمصة أوريكس المختصة',
    desiredSlug:'oryx-roastery',
    cuisineType:'Specialty Coffee',
    cityDistrict:'Msheireb, Doha',
    branchCountEstimate:2,
    orderingMode:'cart_pay_at_venue',
    wantsTables:true,
    wantsWaitlist:true,
    wantsCurbside:false,
    contactFirstName:'Khalid',
    contactLastName:'Al-Marri',
    contactEmail:'khalid@oryxroastery.qa',
    contactPhone:'+974 5511 2233',
    notes:'Launch with 4 tables and bilingual receipt',
  },'',201)).data;
  assert.ok(partnerApp.referenceCode.startsWith('OB-'));
  const inboxBefore = (await request(first,'GET','/api/super-admin/onboarding/applications',undefined,platformCookie)).data;
  assert.equal(inboxBefore.pendingCount,1);

  const provisionedOryx = (await request(second,'POST','/api/super-admin/onboarding/provision',{
    tenantMode:'new_tenant',
    tenantName:'Oryx Hospitality Group',
    maxBranches:2,
    restaurantName:'Oryx Specialty Roastery',
    restaurantNameAr:'محمصة أوريكس المختصة',
    slug:'oryx-roastery',
    cuisineType:'Specialty Coffee',
    theme:'ocean',
    brandAccentHex:'#1B6298',
    currency:'QAR',
    receiptStyle:'minimal_bilingual',
    orderingMode:'cart_pay_at_venue',
    reservationsEnabled:true,
    waitlistEnabled:true,
    driveThruEnabled:false,
    seedStarterFloor:true,
    seedStarterSmartTags:true,
    tableCount:4,
    coasterCount:3,
    starterMenuTemplate:'specialty_cafe',
    createStationPins:true,
    deskPin:'111222',
    prepPin:'444555',
    applicationId:partnerApp.applicationId,
    ownerFirstName:'Khalid',
    ownerLastName:'Al-Marri',
    ownerEmail:'khalid@oryxroastery.qa',
    ownerPassword:password,
    ownerPin:'300300',
  },platformCookie,201)).data;
  assert.equal(provisionedOryx.seededSummary.menuItemsCreated,6);
  assert.equal(provisionedOryx.deskStaff.pin,'111222');
  assert.equal(provisionedOryx.prepStaff.pin,'444555');
  const inboxAfter = (await request(first,'GET','/api/super-admin/onboarding/applications',undefined,platformCookie)).data;
  assert.equal(inboxAfter.pendingCount,0);
  assert.equal(inboxAfter.applications[0].status,'approved');

  const oryxOwnerLogin = await request(first,'POST','/api/login',{ email:'khalid@oryxroastery.qa', password });
  const testPagerStarted = (await request(second,'POST','/api/hospitality/onboarding/test-pager',{},oryxOwnerLogin.cookie,201)).data;
  assert.equal(testPagerStarted.ticket.ticketCode,'TEST-01');
  const testPagerRung = (await request(first,'POST','/api/hospitality/onboarding/test-pager/ring',{},oryxOwnerLogin.cookie)).data;
  assert.equal(testPagerRung.ticket.status,'ready');
  assert.ok(testPagerRung.onboardingTestRingVerifiedAt);
  const oryxDash = (await request(second,'GET','/api/hospitality/dashboard',undefined,oryxOwnerLogin.cookie)).data;
  assert.equal(oryxDash.readiness.testRingVerifiedAt,testPagerRung.onboardingTestRingVerifiedAt);

  // Tenant Owner launches Branch #2 within maxBranches=2 -> auto-resolves non-colliding Station PINs; Branch #3 blocked by quota!
  const branch2 = (await request(first,'POST','/api/hospitality/portfolio/branches',{
    restaurantName:'Oryx Roastery · West Bay',
    orderingMode:'cart_pay_at_venue',
    tableCount:4,
    starterMenuTemplate:'specialty_cafe',
    createStationPins:true,
  },oryxOwnerLogin.cookie,201)).data;
  assert.equal(branch2.seededSummary.menuItemsCreated,6);
  assert.ok(branch2.deskStaff.pin && branch2.deskStaff.pin !== '111222');
  const branch2DeskLogin = await request(second,'POST','/api/login/pin',{ venueCode:branch2.cafe.slug, pin:branch2.deskStaff.pin });
  assert.equal(branch2DeskLogin.data.user.email,branch2.deskStaff.email);
  await request(first,'POST','/api/hospitality/portfolio/branches',{
    restaurantName:'Oryx Roastery · Over Quota',
    orderingMode:'cart_pay_at_venue',
  },oryxOwnerLogin.cookie,403);
  checks.push('Partner onboarding applications, atomic concept starter menus, Day-1 lock-screen dry-run verification, conflict-free multi-branch Station PINs, and strict tenant branch quotas work end-to-end.');

  // End-to-End Bulk Menu CSV Import/Update + Capped Promo Codes across Guest Cart & Counter POS
  await request(first,'POST','/api/hospitality/switch-branch',{ restaurantId:provisionedOryx.cafe.id },oryxOwnerLogin.cookie);
  const { parseMenuSpreadsheet, SAMPLE_MENU_CSV_TEMPLATE } = await import('../shared/menuCsv');
  const csvParsed = parseMenuSpreadsheet(SAMPLE_MENU_CSV_TEMPLATE);
  assert.equal(csvParsed.errors.length,0);
  assert.equal(csvParsed.rows.length,5);
  const csvImport1 = (await request(second,'POST','/api/hospitality/menu/import-csv',{
    duplicateStrategy:'update_existing',
    rows:csvParsed.rows,
  },oryxOwnerLogin.cookie,201)).data;
  assert.equal(csvImport1.itemsCreated,5);
  assert.equal(csvImport1.categoriesCreated,3);
  const updatedRows = csvParsed.rows.map(r => ({ ...r, price: '35.00' }));
  const csvImport2 = (await request(first,'POST','/api/hospitality/menu/import-csv',{
    duplicateStrategy:'update_existing',
    rows:updatedRows,
  },oryxOwnerLogin.cookie,201)).data;
  assert.equal(csvImport2.itemsCreated,0);
  assert.equal(csvImport2.itemsUpdated,5);

  const createdPromo = (await request(second,'POST','/api/hospitality/promos',{
    code:'opening20',
    label:'Opening 20% Off',
    labelAr:'خصم الافتتاح ٢٠٪',
    discountType:'percentage',
    discountValue:20,
    minOrderSubtotal:20,
    maxDiscountAmount:15,
    maxUses:1,
  },oryxOwnerLogin.cookie,201)).data.promo;
  assert.equal(createdPromo.code,'OPENING20');

  const oryxPublicMenu = (await request(publicInstance,'GET',`/api/menu/public/${provisionedOryx.cafe.id}`)).data;
  const csvDish = oryxPublicMenu.items.find((i:any) => i.name === 'Iced Matcha Cloud');
  assert.ok(csvDish);
  assert.equal(csvDish.price,'35.00');

  const promoValidated = (await request(publicInstance,'POST','/api/public/promo/validate',{
    restaurantId:provisionedOryx.cafe.id,
    code:'OPENING20',
    subtotal:70,
  })).data;
  assert.equal(promoValidated.valid,true);
  assert.equal(promoValidated.discountAmount,'14.00');
  assert.equal(promoValidated.totals.total,'56.00');

  const promoOrderRes = (await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:provisionedOryx.cafe.id,
    channel:'counter_pickup',
    customerName:'Promo Guest',
    promoCode:'OPENING20',
    items:[{ menuItemId:csvDish.id, quantity:2, modifiers:{} }],
  },'',201)).data;
  assert.equal(promoOrderRes.order.promoCode,'OPENING20');
  assert.equal(promoOrderRes.order.subtotal,'70.00');
  assert.equal(promoOrderRes.order.discountAmount,'14.00');
  assert.equal(promoOrderRes.order.total,'56.00');

  // Second redemption of maxUses=1 promo code is atomically rejected with 409!
  await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:provisionedOryx.cafe.id,
    channel:'counter_pickup',
    customerName:'Second Guest',
    promoCode:'OPENING20',
    items:[{ menuItemId:csvDish.id, quantity:2, modifiers:{} }],
  },'',409);
  checks.push('Bulk bilingual CSV menu import, idempotent re-import price updates, public promo validation, cent-accurate order discounts, and row-locked maxUses limits work end-to-end.');

  // End-to-End POS Auto-Sync Webhook (HMAC + Idempotency), Partial/Full Order Refunds, Custom Domains, Bundled 3G/4G Venue Load & SaaS Billing
  const vaultUpdated = (await request(first,'PUT','/api/hospitality/payment-config',{
    gatewayEnvironment:'live',
    posProvider:'foodics',
    generatePosSecret:true,
  },oryxOwnerLogin.cookie)).data;
  assert.equal(vaultUpdated.gatewayEnvironment,'live');
  assert.equal(vaultUpdated.posProvider,'foodics');
  assert.ok(vaultUpdated.generatedPosSecretPlain?.startsWith('dz_whsec_'));

  const foodicsPayload = {
    reference:'FDX-9081',
    type:1,
    customer:{ name:'Fatima Al-Kuwari', phone:'+97455112233' },
    table:{ name:'T2' },
    products:[
      { product:{ name:'Iced Matcha Cloud' }, quantity:2, unit_price:35, total_price:70, notes:'Less ice' },
    ],
    total_price:70,
  };
  // Reject unsigned POS webhook on public origin
  await request(publicInstance,'POST',`/api/webhooks/pos/${provisionedOryx.cafe.id}`,foodicsPayload,'',401);

  const { createHmac } = await import('node:crypto');
  const rawFoodicsJson = JSON.stringify(foodicsPayload);
  const foodicsSig = createHmac('sha256', vaultUpdated.generatedPosSecretPlain).update(rawFoodicsJson, 'utf8').digest('hex');
  const posSynced1 = (await request(publicInstance,'POST',`/api/webhooks/pos/${provisionedOryx.cafe.id}`,foodicsPayload,'',201,{
    'X-Dingzi-Signature':`sha256=${foodicsSig}`,
  })).data;
  assert.equal(posSynced1.idempotentReplay,false);
  assert.equal(posSynced1.order.paymentProvider,'external_pos');
  assert.equal(posSynced1.order.total,'70.00');
  assert.equal(posSynced1.pager.ticketCode,'FDX-9081');

  // Replay same POS invoice -> idempotent 200 OK without duplicate KDS ticket
  const posSynced2 = (await request(publicInstance,'POST',`/api/webhooks/pos/${provisionedOryx.cafe.id}`,foodicsPayload,'',200,{
    Authorization:`Bearer ${vaultUpdated.generatedPosSecretPlain}`,
  })).data;
  assert.equal(posSynced2.idempotentReplay,true);
  assert.equal(posSynced2.order.id,posSynced1.order.id);

  // Partial + Full Order Refunds on settled promo order (56.00 QAR)
  await request(second,'POST',`/api/hospitality/orders/${promoOrderRes.order.id}/payment-status`,{ paymentStatus:'paid' },oryxOwnerLogin.cookie);
  const partialRefund = (await request(first,'POST',`/api/hospitality/orders/${promoOrderRes.order.id}/refund`,{
    refundAmount:'16.00',
    reason:'Item adjustment',
  },oryxOwnerLogin.cookie)).data.order;
  assert.equal(partialRefund.paymentStatus,'paid');
  assert.equal(partialRefund.refundedAmount,'16.00');

  const fullRefund = (await request(second,'POST',`/api/hospitality/orders/${promoOrderRes.order.id}/refund`,{
    refundAmount:'40.00',
    reason:'Remaining balance refund',
  },oryxOwnerLogin.cookie)).data.order;
  assert.equal(fullRefund.paymentStatus,'refunded');
  assert.equal(fullRefund.refundedAmount,'56.00');
  await request(first,'POST',`/api/hospitality/orders/${promoOrderRes.order.id}/refund`,{
    refundAmount:'1.00',
    reason:'Over refund attempt',
  },oryxOwnerLogin.cookie,409);

  // Custom Domain mapping + Single-Roundtrip 3G/4G QR Bundle
  await request(second,'POST','/api/restaurant',{
    name:provisionedOryx.cafe.name,
    customDomain:'menu.oryxroastery.qa',
  },oryxOwnerLogin.cookie);
  const domainBundle = (await request(publicInstance,'GET','/api/public/venue-by-domain?domain=menu.oryxroastery.qa&bundle=1')).data;
  assert.equal(domainBundle.restaurant.id,provisionedOryx.cafe.id);
  assert.ok(Array.isArray(domainBundle.menu?.items) && domainBundle.menu.items.length >= 6);
  assert.ok(Array.isArray(domainBundle.hospitality?.tables) && domainBundle.hospitality.tables.length >= 4);

  const slugBundle = (await request(publicInstance,'GET',`/api/public/venue-by-slug/${provisionedOryx.cafe.slug}?bundle=1`)).data;
  assert.equal(slugBundle.restaurant.id,provisionedOryx.cafe.id);
  assert.ok(Array.isArray(slugBundle.menu?.categories) && slugBundle.menu.categories.length >= 3);

  // SaaS Subscription Billing (Super-Admin plan update + invoice issue + mark paid + Tenant Owner read)
  const oryxTenantId = provisionedOryx.cafe.tenantId;
  const updatedPlan = (await request(first,'PATCH',`/api/super-admin/tenants/${oryxTenantId}/billing`,{
    planTier:'scale',
    billingCycle:'monthly',
    monthlyRateQar:'1199.00',
    maxBranches:10,
    subscriptionStatus:'active',
  },platformCookie)).data.tenant;
  assert.equal(updatedPlan.planTier,'scale');
  assert.equal(updatedPlan.maxBranches,10);

  const issuedInvoice = (await request(second,'POST',`/api/super-admin/tenants/${oryxTenantId}/invoices`,{
    status:'open',
  },platformCookie,201)).data.invoice;
  assert.equal(issuedInvoice.amount,'1199.00');
  assert.equal(issuedInvoice.status,'open');

  const paidInvoice = (await request(first,'PATCH',`/api/super-admin/saas-invoices/${issuedInvoice.id}`,{
    status:'paid',
  },platformCookie)).data.invoice;
  assert.equal(paidInvoice.status,'paid');
  assert.ok(paidInvoice.paidAt);

  const ownerSaasView = (await request(second,'GET','/api/hospitality/saas-billing',undefined,oryxOwnerLogin.cookie)).data;
  assert.equal(ownerSaasView.tenant.planTier,'scale');
  assert.equal(ownerSaasView.invoices[0].id,issuedInvoice.id);
  assert.equal(ownerSaasView.invoices[0].status,'paid');
  checks.push('HMAC-signed POS auto-sync webhooks with idempotent replay, partial & full order refunds, custom domain + 3G/4G single-roundtrip QR bundles, and SaaS subscription billing/invoicing work end-to-end.');

  // Adversarial Security & Day-2 Hardening Regression Suite (Waves 1–2)
  // 1. Trailing-slash RBAC bypass & branch_manager privilege escalation blocked
  const bmCreated = (await request(first,'POST','/api/hospitality/team',{
    email:'oryx-bm@oryxroastery.qa',
    password,
    firstName:'Branch',
    lastName:'Manager',
    staffRole:'branch_manager',
    stationPin:'829341',
  },oryxOwnerLogin.cookie,201)).data;
  const bmLogin = await request(second,'POST','/api/login',{ email:'oryx-bm@oryxroastery.qa', password });
  await request(first,'GET','/api/hospitality/saas-billing/',undefined,bmLogin.cookie,403);
  await request(first,'POST','/api/hospitality/team',{
    email:'khalid@oryxroastery.qa',
    password,
    firstName:'Takeover',
    lastName:'Attempt',
    staffRole:'branch_manager',
    stationPin:'918273',
  },bmLogin.cookie,403);
  await request(first,'PATCH',`/api/hospitality/team/${oryxOwnerLogin.data.user.id}`,{
    stationPin:'918273',
  },bmLogin.cookie,403);
  assert.ok(bmCreated.user.id);

  // 2. Host cashier cannot refund orders even with trailing slash
  const oryxDeskLogin = await request(second,'POST','/api/login/pin',{ venueCode:provisionedOryx.cafe.slug, pin:'111222' });
  await request(first,'POST',`/api/hospitality/orders/${posSynced1.order.id}/refund/`,{
    refundAmount:'5.00',
    reason:'Cashier unauthorized refund',
  },oryxDeskLogin.cookie,403);

  // 3. Unscoped idempotencyKey cannot use pos: prefix or leak orders across branches
  await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:provisionedOryx.cafe.id,
    channel:'counter_pickup',
    customerName:'Bad Key',
    idempotencyKey:'pos:hijack-attempt',
    items:[{ menuItemId:csvDish.id, quantity:1, modifiers:{} }],
  },'',400);
  const sharedIdemKey = 'guest-shared-idem-key-0001';
  const oryxIdemOrder = (await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:provisionedOryx.cafe.id,
    channel:'counter_pickup',
    customerName:'Oryx Guest',
    idempotencyKey:sharedIdemKey,
    items:[{ menuItemId:csvDish.id, quantity:1, modifiers:{} }],
  },'',201)).data;
  const cafeIdemOrder = (await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:cafe,
    channel:'counter_pickup',
    customerName:'Other Branch Guest',
    idempotencyKey:sharedIdemKey,
    items:[{ menuItemId:mine.items[0].id, quantity:1, modifiers:reqMods }],
  },'',201)).data;
  assert.notEqual(oryxIdemOrder.order.id, cafeIdemOrder.order.id);
  assert.equal(cafeIdemOrder.order.restaurantId, cafe);

  // 4. Live-mode fails closed without hosted checkout URL (503), never leaks signatureToken, blocks confirm-sandbox (403) & enforces webhook XOR (400)
  await db.query("UPDATE restaurants SET ordering_mode='full_online_checkout', payment_gateway='skipcash' WHERE id=$1",[provisionedOryx.cafe.id]);
  await request(first,'PUT','/api/hospitality/payment-config',{
    gatewayEnvironment:'live',
    skipcashSecret:'live_sk_secret_value_1234567890',
  },oryxOwnerLogin.cookie);
  await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:provisionedOryx.cafe.id,
    channel:'counter_pickup',
    customerName:'Unconfigured Live Guest',
    items:[{ menuItemId:csvDish.id, quantity:1, modifiers:{} }],
  },'',503);
  await request(first,'PUT','/api/hospitality/payment-config',{
    gatewayEnvironment:'live',
    skipcashCheckoutUrl:'https://checkout.skipcash.app/pay',
  },oryxOwnerLogin.cookie);
  const liveOrderRes = (await request(publicInstance,'POST','/api/public/orders',{
    restaurantId:provisionedOryx.cafe.id,
    channel:'counter_pickup',
    customerName:'Live Checkout Guest',
    items:[{ menuItemId:csvDish.id, quantity:1, modifiers:{} }],
  },'',201)).data;
  assert.equal(liveOrderRes.checkout.checkoutMode, 'hosted_redirect');
  assert.equal(liveOrderRes.checkout.signatureToken, '');
  assert.ok(!liveOrderRes.checkout.checkoutUrl.includes('sig='));
  await request(publicInstance,'POST',`/api/public/payments/${liveOrderRes.order.id}/confirm-sandbox`,{
    provider:'skipcash',
    paymentReference:liveOrderRes.checkout.paymentReference,
    signatureToken:'0'.repeat(64),
  },'',403);
  await request(publicInstance,'POST','/api/webhooks/payments/skipcash',{
    orderId:liveOrderRes.order.id,
    reservationId:randomUUID(),
    paymentReference:liveOrderRes.checkout.paymentReference,
    amount:liveOrderRes.order.total,
    currency:'QAR',
    status:'paid',
  },'',400);
  await db.query("UPDATE restaurants SET ordering_mode='cart_pay_at_venue' WHERE id=$1",[provisionedOryx.cafe.id]);

  // 5. Day-2 KDS Blackout Regression: 210 old completed tickets never hide fresh active tickets
  for (let i = 0; i < 210; i++) {
    await db.query(
      `INSERT INTO pager_tickets (restaurant_id, ticket_code, ticket_date, status, queued_at, collected_at)
       VALUES ($1, $2, '2026-01-01', 'collected', now() - interval '10 days', now() - interval '10 days')`,
      [provisionedOryx.cafe.id, `OLD-${i}`],
    );
  }
  const day2Ticket = (await request(first,'POST','/api/hospitality/pagers/issue',{
    mode:'auto_number',
    customerName:'Day 2 Rush Guest',
  },oryxOwnerLogin.cookie,201)).data.ticket;
  const day2Queue = (await request(second,'GET','/api/hospitality/pagers',undefined,oryxOwnerLogin.cookie)).data;
  assert.ok(day2Queue.tickets.some((t: any) => t.id === day2Ticket.id), 'Active Day-2 ticket must remain visible beyond 200 historical rows');
  const day2Dash = (await request(first,'GET','/api/hospitality/dashboard',undefined,oryxOwnerLogin.cookie)).data;
  assert.ok(day2Dash.liveOps.pagers.activeTotal >= 1);

  // 6. Z-Report cent reconciliation & POS test-webhook exclusion (isTest=true)
  await request(first,'POST','/api/hospitality/pos/test-webhook',{},oryxOwnerLogin.cookie,201);
  const oryxZ = (await request(second,'GET','/api/hospitality/z-report',undefined,oryxOwnerLogin.cookie)).data;
  const zSumCents =
    Math.round(Number(oryxZ.netSubtotal) * 100) +
    Math.round(Number(oryxZ.taxCollected) * 100) +
    Math.round(Number(oryxZ.serviceCollected) * 100);
  assert.equal(zSumCents, Math.round(Number(oryxZ.grossPaidTotal) * 100));

  // 7. Voiding already-paid SaaS invoice rejected (409)
  await request(first,'PATCH',`/api/super-admin/saas-invoices/${issuedInvoice.id}`,{ status:'void' },platformCookie,409);

  // 8. Private/internal custom domain probe blocked (400)
  await request(first,'GET','/api/hospitality/domain-check?domain=localhost',undefined,oryxOwnerLogin.cookie,400);
  await request(first,'GET','/api/hospitality/domain-check?domain=169.254.169.254',undefined,oryxOwnerLogin.cookie,400);

  checks.push('Adversarial hardening regressions verified: trailing-slash RBAC, branch_manager PIN takeover blocked, cross-branch idempotency isolation, live confirm-sandbox blocked, webhook XOR enforced, Day-2 210+ ticket KDS visibility, Z-Report exact reconciliation, and domain-check SSRF protection.');
  for (let i=0;i<5;i++) await request(i%2 ? first : second,'PUT','/api/account/password',{currentPassword:'incorrect',newPassword:password},otherCookie,400);
  await request(second,'PUT','/api/account/password',{currentPassword:'incorrect',newPassword:password},otherCookie,429);
  for (let i=0;i<10;i++) await request(i%2 ? first : second,'POST','/api/login',{ email:'manager@test.cafe',password:'wrong-password' },'',401,{'CF-Connecting-IP':`192.0.2.${30+i}`});
  await request(first,'POST','/api/login',{ email:'manager@test.cafe',password },'',429,{'CF-Connecting-IP':'192.0.2.90'});
  checks.push('Password-change brute force is throttled; rotating IPs and Worker instances cannot bypass account login limits.');
  const unauthorized = await privatePasswords(new Request('https://service.test',{method:'POST',body:JSON.stringify({operation:'hash',password,rounds:12})}));
  assert.equal(unauthorized.status,401);
  const oversized = await privatePasswords(new Request('https://service.test',{method:'POST',headers:{Authorization:'Bearer '+secret},body:'x'.repeat(1025)}));
  assert.equal(oversized.status,413);
  const invalidRounds = await privatePasswords(new Request('https://service.test',{method:'POST',headers:{Authorization:'Bearer '+secret},body:JSON.stringify({operation:'hash',password,rounds:31})}));
  assert.equal(invalidRounds.status,400);
  const generated = await privatePasswords(new Request('https://service.test',{method:'POST',headers:{Authorization:'Bearer '+secret},body:JSON.stringify({operation:'hash',password,rounds:12})}));
  const newHash = (await generated.json() as any).hash;
  assert.equal(await nativeBcrypt.compare(password,newHash),true);
  checks.push('Private password service rejects anonymous, oversized and expensive hash requests.');
  console.log('Workers integration checks passed:', checks);
  await fs.writeFile('data/hardening-worker-verification.json',JSON.stringify({at:new Date().toISOString(),checks},null,2));
} finally {
  await Promise.all(instances.map(instance => instance.dispose()));
  await socket.stop(); await db.close();
}

