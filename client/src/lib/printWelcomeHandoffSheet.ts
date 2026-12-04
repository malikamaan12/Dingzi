import QRCodeStyling from 'qr-code-styling';
import { MANAGEMENT_ORIGIN, publicExperienceOrigin } from '@shared/menuIdentity';

export interface WelcomeHandoffSheetInput {
  cafeName: string;
  cafeNameAr?: string | null;
  slug: string;
  tenantName: string;
  orderingMode: string;
  openingHours?: string | null;
  ownerEmail: string;
  ownerPasswordPlain?: string;
  ownerPin?: string;
  deskStaff?: { email: string; pin?: string };
  prepStaff?: { email: string; pin?: string };
  staffRoster?: { email: string; name: string; staffRole: string; hasStationPin: boolean }[];
  counts: {
    menuItems: number;
    tables: number;
    bays: number;
    smartTags: number;
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function renderQrSvgMarkup(url: string, size = 164): Promise<string> {
  try {
    const qr = new QRCodeStyling({
      width: size,
      height: size,
      type: 'svg',
      data: url,
      margin: 6,
      dotsOptions: { color: '#17132E', type: 'rounded' },
      backgroundOptions: { color: '#FFFFFF' },
      cornersSquareOptions: { type: 'extra-rounded', color: '#6236FF' },
      cornersDotOptions: { type: 'dot', color: '#4B1FE0' },
    });
    const raw = await qr.getRawData('svg');
    if (raw) {
      return 'text' in raw ? await raw.text() : new TextDecoder().decode(raw as unknown as Uint8Array);
    }
  } catch {
    /* Fall back cleanly if browser SVG blob serialization is unavailable */
  }
  return '';
}

const MODE_LABELS: Record<string, string> = {
  browse_and_pager: 'Browse Menu + Counter Virtual Pager',
  cart_pay_at_venue: 'Order from QR · Settle at Venue',
  full_online_checkout: 'Full Online Card Checkout',
};

export async function buildWelcomeHandoffHtml(data: WelcomeHandoffSheetInput): Promise<string> {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicBase = publicExperienceOrigin(origin);
  const staffOrigin =
    MANAGEMENT_ORIGIN && !MANAGEMENT_ORIGIN.includes('.example.workers.dev') ? MANAGEMENT_ORIGIN : origin;

  const guestMenuUrl = `${publicBase}/v/${data.slug}`;
  const clearScreenUrl = `${publicBase}/screen/${data.slug}`;
  const staffLoginUrl = `${staffOrigin}/login`;
  const frontDeskUrl = `${staffOrigin}/admin/front-desk`;
  const prepStationUrl = `${staffOrigin}/admin/station`;

  const [menuQrSvg, screenQrSvg] = await Promise.all([
    renderQrSvgMarkup(guestMenuUrl, 160),
    renderQrSvgMarkup(clearScreenUrl, 160),
  ]);

  const pinRowsHtml: string[] = [];
  if (data.ownerEmail) {
    pinRowsHtml.push(`
      <tr>
        <td><span class="pill">Tenant Owner</span></td>
        <td class="mono">${escapeHtml(data.ownerEmail)}</td>
        <td class="mono">${data.ownerPasswordPlain ? escapeHtml(data.ownerPasswordPlain) : 'Set during onboarding'}</td>
        <td class="mono"><strong>${data.ownerPin ? escapeHtml(data.ownerPin) : 'Configured'}</strong></td>
        <td class="mono">/admin</td>
      </tr>
    `);
  }
  if (data.deskStaff) {
    pinRowsHtml.push(`
      <tr>
        <td><span class="pill">Front Desk / Cashier</span></td>
        <td class="mono">${escapeHtml(data.deskStaff.email)}</td>
        <td class="mono">Station PIN Login</td>
        <td class="mono"><strong>${data.deskStaff.pin ? escapeHtml(data.deskStaff.pin) : 'Assigned'}</strong></td>
        <td class="mono">/admin/front-desk</td>
      </tr>
    `);
  }
  if (data.prepStaff) {
    pinRowsHtml.push(`
      <tr>
        <td><span class="pill dark">Kitchen / Barista KDS</span></td>
        <td class="mono">${escapeHtml(data.prepStaff.email)}</td>
        <td class="mono">Station PIN Login</td>
        <td class="mono"><strong>${data.prepStaff.pin ? escapeHtml(data.prepStaff.pin) : 'Assigned'}</strong></td>
        <td class="mono">/admin/station</td>
      </tr>
    `);
  }
  if (!data.deskStaff && !data.prepStaff && data.staffRoster?.length) {
    for (const member of data.staffRoster) {
      if (member.email === data.ownerEmail) continue;
      pinRowsHtml.push(`
        <tr>
          <td><span class="pill">${escapeHtml(member.staffRole.replace('_', ' '))}</span></td>
          <td class="mono">${escapeHtml(member.email)}</td>
          <td class="mono">${escapeHtml(member.name)}</td>
          <td class="mono"><strong>${member.hasStationPin ? '6-Digit PIN Ready' : 'Email Login'}</strong></td>
          <td class="mono">${member.staffRole === 'prep_barista' ? '/admin/station' : '/admin/front-desk'}</td>
        </tr>
      `);
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>dingzi Setup Pack — ${escapeHtml(data.cafeName)}</title>
  <style>
    @page { size: A4 portrait; margin: 11mm 12mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Inter', 'Segoe UI', -apple-system, sans-serif; color: #17132E; background: #FFFFFF; font-size: 9pt; line-height: 1.45; max-width: 780px; margin: 0 auto; padding: 14px; }
    @media print { body { padding: 0; max-width: none; } .no-print { display: none !important; } }
    .toolbar { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 12px; }
    .btn { background: #6236FF; color: #FFFFFF; border: none; border-radius: 10px; padding: 9px 16px; font-weight: 700; font-size: 9pt; cursor: pointer; }
    .hero { background: #17132E; color: #FFFFFF; border-radius: 14px; padding: 18px 20px; display: flex; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 14px; }
    .hero h1 { font-size: 16pt; font-weight: 800; letter-spacing: -0.02em; }
    .hero p { font-size: 8.5pt; color: #D6D2EC; margin-top: 3px; }
    .badge { background: #C8FF42; color: #17132E; font-weight: 800; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.05em; padding: 5px 11px; border-radius: 999px; white-space: nowrap; }
    .qr-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
    .qr-card { border: 1.5px solid #E5E2F2; background: #F6F5FC; border-radius: 14px; padding: 14px; display: flex; align-items: center; gap: 14px; }
    .qr-box { background: #FFFFFF; border: 1px solid #E5E2F2; border-radius: 12px; padding: 6px; flex-shrink: 0; display: grid; place-items: center; width: 174px; height: 174px; }
    .qr-meta h3 { font-size: 10pt; font-weight: 800; margin-bottom: 4px; }
    .qr-meta p { font-size: 8pt; color: #57507A; margin-bottom: 6px; }
    .mono { font-family: 'JetBrains Mono', 'Cascadia Mono', Consolas, monospace; font-size: 8pt; word-break: break-all; }
    .url { color: #4B1FE0; font-weight: 700; text-decoration: none; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
    .stat { border: 1px solid #E5E2F2; border-radius: 10px; padding: 8px 10px; background: #FFFFFF; }
    .stat span { display: block; font-size: 7.2pt; color: #57507A; text-transform: uppercase; font-weight: 700; letter-spacing: 0.04em; }
    .stat strong { font-size: 12pt; font-weight: 800; color: #17132E; }
    h2 { font-size: 10.5pt; font-weight: 800; border-bottom: 2px solid #17132E; padding-bottom: 4px; margin-bottom: 8px; }
    table { width: 100%; border-collapse: collapse; border: 1px solid #E5E2F2; margin-bottom: 14px; font-size: 8.2pt; }
    thead th { background: #17132E; color: #FFFFFF; text-align: left; padding: 6px 8px; font-size: 7.2pt; text-transform: uppercase; letter-spacing: 0.04em; }
    tbody td { padding: 6px 8px; border-bottom: 1px solid #E5E2F2; }
    .pill { display: inline-block; background: #EFEAFF; color: #4B1FE0; font-weight: 700; font-size: 7.2pt; padding: 2px 7px; border-radius: 5px; }
    .pill.dark { background: #17132E; color: #C8FF42; }
    .steps { background: #EFEAFF; border: 1px solid #D5CAFF; border-radius: 12px; padding: 12px 14px; font-size: 8.2pt; }
    .steps ol { padding-left: 18px; margin-top: 5px; }
    .steps li { margin-bottom: 3px; }
    .foot { margin-top: 12px; padding-top: 8px; border-top: 1px solid #E5E2F2; display: flex; justify-content: space-between; font-size: 7.5pt; color: #57507A; }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <button class="btn" id="dingzi-print-btn" type="button">Print / Save as PDF</button>
  </div>

  <header class="hero">
    <div>
      <h1>${escapeHtml(data.cafeName)}${data.cafeNameAr ? ` · ${escapeHtml(data.cafeNameAr)}` : ''}</h1>
      <p>${escapeHtml(data.tenantName)} · ${escapeHtml(MODE_LABELS[data.orderingMode] || data.orderingMode)}</p>
    </div>
    <span class="badge">dingzi Welcome Kit</span>
  </header>

  <section class="qr-grid">
    <div class="qr-card">
      <div class="qr-box">${menuQrSvg}</div>
      <div class="qr-meta">
        <h3>1. Permanent Guest Menu QR</h3>
        <p>Place at counter or tables. Guests browse EN/AR menu, order, and arm lock-screen pager ringing.</p>
        <a class="mono url" href="${escapeHtml(guestMenuUrl)}">${escapeHtml(guestMenuUrl)}</a>
      </div>
    </div>
    <div class="qr-card">
      <div class="qr-box">${screenQrSvg}</div>
      <div class="qr-meta">
        <h3>2. Clear Counter QR &amp; Ready Screen</h3>
        <p>Open full-screen on a counter iPad or entrance TV so walk-in guests scan &amp; see ready numbers.</p>
        <a class="mono url" href="${escapeHtml(clearScreenUrl)}">${escapeHtml(clearScreenUrl)}</a>
      </div>
    </div>
  </section>

  <section class="stats">
    <div class="stat"><span>Venue Code (PIN Tab)</span><strong class="mono">${escapeHtml(data.slug)}</strong></div>
    <div class="stat"><span>Starter Menu</span><strong>${data.counts.menuItems} Dishes</strong></div>
    <div class="stat"><span>Floor &amp; Curbside</span><strong>${data.counts.tables} Tables · ${data.counts.bays} Bays</strong></div>
    <div class="stat"><span>Smart QR / NFC Tags</span><strong>${data.counts.smartTags} Active</strong></div>
  </section>

  <h2>3. Staff Portal &amp; Tablet Station Logins</h2>
  <p style="font-size:8.2pt;color:#57507A;margin-bottom:6px;">
    Sign-In Portal: <a class="mono url" href="${escapeHtml(staffLoginUrl)}">${escapeHtml(staffLoginUrl)}</a> ·
    Venue Code for 6-Digit PIN Tab: <strong class="mono" style="color:#17132E;">${escapeHtml(data.slug)}</strong>
  </p>
  <table>
    <thead>
      <tr>
        <th>Role</th>
        <th>Email</th>
        <th>Password / Mode</th>
        <th>Station PIN</th>
        <th>Station Screen</th>
      </tr>
    </thead>
    <tbody>
      ${pinRowsHtml.join('')}
    </tbody>
  </table>

  <section class="steps">
    <strong>Day-1 Go-Live Quick Check (3 Minutes)</strong>
    <ol>
      <li>Open <strong>${escapeHtml(frontDeskUrl)}</strong> on the Reception/Cashier iPad and sign in with Venue Code <strong class="mono">${escapeHtml(data.slug)}</strong> + Front Desk PIN.</li>
      <li>Open <strong>${escapeHtml(prepStationUrl)}</strong> on the Kitchen/Barista tablet and sign in with the Kitchen Prep PIN.</li>
      <li>Sign in as Owner at <strong>${escapeHtml(staffLoginUrl)}</strong>, run the 1-tap <strong>Test Pager Ring</strong> dry-run on your phone, and start serving guests.</li>
    </ol>
  </section>

  <footer class="foot">
    <span><strong>dingzi</strong> Hospitality Operating Platform · Menus, tables, and pickup — made dingzi.</span>
    <span>Venue Slug: /v/${escapeHtml(data.slug)}</span>
  </footer>
</body>
</html>`;
}

export async function printWelcomeHandoffSheet(data: WelcomeHandoffSheetInput): Promise<void> {
  const html = await buildWelcomeHandoffHtml(data);
  const win = window.open('', '_blank', 'width=900,height=980');
  if (!win) {
    await downloadWelcomeHandoffHtml(data);
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.document.getElementById('dingzi-print-btn')?.addEventListener('click', () => {
    try {
      win.print();
    } catch {}
  });
  win.focus();
  window.setTimeout(() => {
    try {
      win.print();
    } catch {
      /* User can click the toolbar Print button */
    }
  }, 280);
}

export async function downloadWelcomeHandoffHtml(data: WelcomeHandoffSheetInput): Promise<void> {
  const html = await buildWelcomeHandoffHtml(data);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dingzi-welcome-kit-${data.slug}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
}
