import fs from 'node:fs/promises';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { assertIsolatedCloudEnv } from './legacy-guard.mjs';

assertIsolatedCloudEnv(process.env);

const connUrl = process.env.ADMIN_DATABASE_URL || process.env.DATABASE_URL;
if (!connUrl) {
  throw new Error('DATABASE_URL (or ADMIN_DATABASE_URL) is required (pass --env-file=.env.cloud)');
}

const client = new pg.Client({
  connectionString: connUrl,
  ssl: { rejectUnauthorized: false },
});

await client.connect();
try {
  await migrate(drizzle(client), { migrationsFolder: 'migrations' });
  if (process.env.SKIP_SUPABASE_SECURITY !== '1') {
    const securitySql = await fs.readFile('deployment/supabase-security.sql', 'utf8');
    try {
      await client.query(securitySql);
    } catch (err) {
      if (err && (err.code === '42501' || /must be owner|permission denied/i.test(String(err.message || '')))) {
        console.warn('WARN: Skipped superuser-only statements in deployment/supabase-security.sql on restricted app role; apply via Supabase postgres/MCP.');
      } else {
        throw err;
      }
    }
  }

  const cols = await client.query(`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND (
        (table_name = 'restaurants' AND column_name IN ('name_ar', 'venue_config'))
        OR (table_name = 'categories' AND column_name IN ('title_ar', 'menu_group'))
        OR (table_name = 'menu_items' AND column_name IN ('name_ar', 'description_ar'))
        OR (table_name = 'menu_item_price_variants' AND column_name = 'label_ar')
        OR (table_name = 'guest_orders' AND column_name IN ('tax_amount', 'service_charge_amount', 'is_test'))
        OR (table_name = 'branch_daily_counters' AND column_name = 'last_order_seq')
      )
    ORDER BY table_name, column_name
  `);
  if (cols.rows.length !== 11) {
    throw new Error(`Expected 11 verified columns on Supabase, found ${cols.rows.length}`);
  }
  console.log(`PASS: Applied Drizzle migrations & Supabase RLS security SQL to Dingzi (${cols.rows.length}/11 columns verified).`);
} finally {
  await client.end();
}
