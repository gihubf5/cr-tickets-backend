// Creates ticket_reassignments: one row per developer / release / tester change,
// with the mandatory remark explaining why. Backs the Reassignment Report.
// Changes made before remarks were required are backfilled from
// ticket_activity_log with a placeholder remark. Safe to re-run.
require('dotenv').config();
const db = require('../db');

const NO_REMARK = '(No remark - changed before remarks were required)';

async function main() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS ticket_reassignments (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      change_type TEXT NOT NULL CHECK (change_type IN ('Developer', 'Release', 'Tester')),
      from_value TEXT,
      to_value TEXT,
      remark TEXT NOT NULL,
      changed_by INTEGER REFERENCES users(id),
      changed_by_role TEXT,
      changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await db.query('CREATE INDEX IF NOT EXISTS idx_ticket_reassignments_changed_at ON ticket_reassignments (changed_at DESC)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_ticket_reassignments_ticket ON ticket_reassignments (ticket_id)');
  console.log('ticket_reassignments table ready');

  // Backfill: only old activity rows (new ones carry "| Remark:" and already have
  // their own ticket_reassignments row), and only those not already copied.
  const patterns = [
    { type: 'Developer', re: '^Developer reassigned from (.+?) to (.+?)( \\(.*\\))?$' },
    { type: 'Release', re: '^Moved from release (.+?) to (.+)$' },
    { type: 'Tester', re: '^Tester reassigned from (.+?) to (.+)$' },
  ];
  for (const p of patterns) {
    const { rowCount } = await db.query(
      `INSERT INTO ticket_reassignments (ticket_id, change_type, from_value, to_value, remark, changed_by, changed_by_role, changed_at)
       SELECT a.ticket_id, $1, (regexp_match(a.note, $2))[1], (regexp_match(a.note, $2))[2], $3,
              a.actor_id, a.actor_role, a.created_at
       FROM ticket_activity_log a
       WHERE a.note ~ $2
         AND a.note NOT LIKE '%| Remark:%'
         AND NOT EXISTS (
           SELECT 1 FROM ticket_reassignments r
           WHERE r.ticket_id = a.ticket_id AND r.change_type = $1 AND r.changed_at = a.created_at)`,
      [p.type, p.re, NO_REMARK]
    );
    console.log(`Backfilled ${rowCount} earlier ${p.type} change(s)`);
  }
}

main()
  .then(() => process.exit(0))
  .catch(err => { console.error(err); process.exit(1); });
