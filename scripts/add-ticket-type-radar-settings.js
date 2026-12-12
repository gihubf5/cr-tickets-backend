// One-time setup (idempotent): adds the Ticket Type master, the Radar Task ID
// and Ticket Type columns on tickets, and an app_settings table used for the
// "allow Support Staff to create tickets" admin toggle.
// Run with: node scripts/add-ticket-type-radar-settings.js
const db = require('../db');

const TICKET_TYPES = [
  { code: 'CR', name: 'Customer Change' },
  { code: 'PT', name: 'Product Tuning' },
  { code: 'BUG', name: 'Bug Fixing' },
];

async function run() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS ticket_types (
      id SERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT UNIQUE NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS ticket_type TEXT');
  await db.query('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS radar_task_id TEXT');
  await db.query('CREATE INDEX IF NOT EXISTS idx_tickets_radar_task_id ON tickets (radar_task_id)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_tickets_ticket_type ON tickets (ticket_type)');

  for (const t of TICKET_TYPES) {
    await db.query(
      'INSERT INTO ticket_types (code, name) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING',
      [t.code, t.name]
    );
  }

  await db.query(
    `INSERT INTO app_settings (key, value) VALUES ('allow_support_create_ticket', 'true')
     ON CONFLICT (key) DO NOTHING`
  );

  // Best-effort backfill so existing tickets get a ticket_type code from their legacy cr_type text.
  await db.query(`
    UPDATE tickets SET ticket_type = 'PT' WHERE ticket_type IS NULL AND cr_type = 'Product Tuning'
  `);
  await db.query(`
    UPDATE tickets SET ticket_type = 'CR' WHERE ticket_type IS NULL AND cr_type = 'Customer Change'
  `);

  console.log('Ticket Types / Radar Task ID / App Settings setup complete.');
}

run()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Failed:', err);
    process.exit(1);
  });
