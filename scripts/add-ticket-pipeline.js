// One-time setup: moves the ticket status model from an admin-editable Statuses
// master + manual status picking to a strict, system-assigned pipeline. Adds the
// new release/ticket columns and support tables, migrates every existing ticket's
// free-text status onto the new canonical set, and drops the retired Statuses
// master. Idempotent - safe to re-run.
// Run with: node scripts/add-ticket-pipeline.js
const db = require('../db');

async function run() {
  await db.query(`
    ALTER TABLE releases
      ADD COLUMN IF NOT EXISTS release_type TEXT NOT NULL DEFAULT 'Main'
  `);
  await db.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT FROM information_schema.check_constraints
        WHERE constraint_name = 'releases_release_type_check'
      ) THEN
        ALTER TABLE releases ADD CONSTRAINT releases_release_type_check
          CHECK (release_type IN ('Main', 'Patch'));
      END IF;
    END $$;
  `);

  await db.query(`
    ALTER TABLE tickets
      ADD COLUMN IF NOT EXISTS hold_note TEXT,
      ADD COLUMN IF NOT EXISTS overall_test_result TEXT,
      ADD COLUMN IF NOT EXISTS testing_round INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS declined_reason TEXT
  `);
  await db.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT FROM information_schema.check_constraints
        WHERE constraint_name = 'tickets_overall_test_result_check'
      ) THEN
        ALTER TABLE tickets ADD CONSTRAINT tickets_overall_test_result_check
          CHECK (overall_test_result IN ('Success', 'Need Improvement', 'Failed'));
      END IF;
    END $$;
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS release_developer_effort (
      id SERIAL PRIMARY KEY,
      release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
      developer_id INTEGER NOT NULL REFERENCES users(id),
      available_days NUMERIC NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (release_id, developer_id)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS ticket_test_cases (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      round INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL,
      result TEXT CHECK (result IN ('Pass', 'Fail')),
      created_by INTEGER REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS ticket_activity_log (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      from_status TEXT,
      to_status TEXT,
      note TEXT,
      actor_id INTEGER REFERENCES users(id),
      actor_role TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    INSERT INTO app_settings (key, value)
    VALUES ('work_hours_per_day', '8')
    ON CONFLICT (key) DO NOTHING
  `);

  // --- Migrate every ticket's free-text status onto the new canonical pipeline ---
  const before = await db.query(`SELECT status, COUNT(*) FROM tickets GROUP BY status ORDER BY status`);
  console.log('Status counts BEFORE migration:');
  before.rows.forEach(r => console.log(`  ${r.status}: ${r.count}`));

  // 1. Released stays Released.
  // 2. Legacy decline-type outcomes -> Declined (old status kept as declined_reason).
  await db.query(`
    UPDATE tickets SET declined_reason = status, status = 'Declined'
    WHERE status IN ('Rejected', 'Not Considered', 'Already Available', 'Another Ticket Exists')
  `);
  // 3. Hold stays Hold, backfill a placeholder note if missing.
  await db.query(`
    UPDATE tickets SET hold_note = 'Migrated from legacy Hold status'
    WHERE status = 'Hold' AND hold_note IS NULL
  `);

  // 4. Everything else derived from real ticket data.
  // Ordered most-advanced-signal-first so a ticket already in Code Review/Under
  // Testing isn't wrongly demoted by the generic estimate/schedule/work checks
  // (e.g. a reviewed ticket with no logged hours yet).
  await db.query(`
    UPDATE tickets t SET status = CASE
      WHEN t.status IS NULL THEN 'Unassigned'
      WHEN t.release_id IS NULL THEN 'Unassigned'
      WHEN t.developer_id IS NULL THEN 'Version Tagged'
      WHEN t.status = 'Under Testing' AND t.tester_id IS NOT NULL THEN 'Under Testing'
      WHEN t.status = 'Under Testing' THEN 'Development Completed'
      WHEN t.status = 'Code Review / Merge Queue' THEN 'Code Review & Merge'
      WHEN t.estimated_hours IS NULL OR t.estimated_hours <= 0 THEN 'Not Estimated'
      WHEN NOT EXISTS (
        SELECT 1 FROM developer_logs dl WHERE dl.ticket_id = t.id AND dl.scheduled_start_date IS NOT NULL
      ) THEN 'Estimated'
      WHEN NOT EXISTS (
        SELECT 1 FROM developer_logs dl WHERE dl.ticket_id = t.id AND dl.actual_hours > 0
      ) THEN 'Scheduled'
      ELSE 'Under Development'
    END
    WHERE t.status IS DISTINCT FROM 'Released'
      AND t.status IS DISTINCT FROM 'Declined'
      AND t.status IS DISTINCT FROM 'Hold'
  `);

  const after = await db.query(`SELECT status, COUNT(*) FROM tickets GROUP BY status ORDER BY status`);
  console.log('Status counts AFTER migration:');
  after.rows.forEach(r => console.log(`  ${r.status}: ${r.count}`));

  // Statuses master is retired - status is now system-assigned only.
  await db.query(`DROP TABLE IF EXISTS statuses`);

  console.log('Ticket pipeline migration complete: releases.release_type, new ticket columns, ' +
    'release_developer_effort / ticket_test_cases / ticket_activity_log tables, work_hours_per_day setting, ' +
    'statuses master dropped.');
}

run()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Failed:', err);
    process.exit(1);
  });
