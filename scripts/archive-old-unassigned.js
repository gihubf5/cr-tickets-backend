// Follow-up to the release/ticket cleanup: the "Unassigned" intake queue was
// kept active regardless of age in that pass, but the user now wants it
// trimmed too - only Unassigned tickets created on/after 2026-12-01 stay
// active; anything older is soft-archived (same archived_at flag, nothing
// deleted, still reachable via the Archived Tickets search).
require('dotenv').config();
const db = require('../db');

const CUTOFF = '2026-12-01';

async function main() {
  const before = await db.query("SELECT COUNT(*) FROM tickets WHERE status = 'Unassigned' AND archived_at IS NULL");
  console.log(`Active Unassigned tickets before: ${before.rows[0].count}`);

  const archived = await db.query(
    `UPDATE tickets SET archived_at = NOW()
     WHERE status = 'Unassigned' AND archived_at IS NULL AND created_at < $1
     RETURNING id, ticket_no`,
    [CUTOFF]
  );
  console.log(`Archived ${archived.rowCount} Unassigned tickets created before ${CUTOFF}`);

  const after = await db.query("SELECT COUNT(*) FROM tickets WHERE status = 'Unassigned' AND archived_at IS NULL");
  console.log(`Active Unassigned tickets after: ${after.rows[0].count}`);

  process.exit(0);
}

main().catch(err => {
  console.error('Archive old unassigned failed:', err);
  process.exit(1);
});
