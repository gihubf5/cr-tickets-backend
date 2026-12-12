// One-time setup: adds the estimated_hours column to tickets (idempotent).
// Run with: node scripts/add-ticket-estimated-hours.js
const db = require('../db');

async function run() {
  await db.query(`ALTER TABLE tickets ADD COLUMN IF NOT EXISTS estimated_hours NUMERIC`);
  console.log('tickets.estimated_hours column is present.');
}

run().then(() => process.exit(0)).catch(err => { console.error(err); process.exit(1); });
