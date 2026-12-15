// One-time setup: turns the flat `version_releases` master into a full Release
// Plan entity (status lifecycle + planning dates), adds QA/testing columns to
// tickets, and seeds the new role names. Idempotent - safe to re-run.
// Run with: node scripts/add-release-plans.js
const db = require('../db');

async function run() {
  await db.query(`
    DO $$
    BEGIN
      IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'version_releases')
         AND NOT EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'releases') THEN
        ALTER TABLE version_releases RENAME TO releases;
      END IF;
    END $$;
  `);

  // In case neither table exists yet (fresh DB) - create releases from scratch.
  await db.query(`
    CREATE TABLE IF NOT EXISTS releases (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    ALTER TABLE releases
      ADD COLUMN IF NOT EXISTS description TEXT,
      ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Planning',
      ADD COLUMN IF NOT EXISTS planned_dev_start_date DATE,
      ADD COLUMN IF NOT EXISTS planned_dev_freeze_date DATE,
      ADD COLUMN IF NOT EXISTS planned_merge_review_start_date DATE,
      ADD COLUMN IF NOT EXISTS planned_test_release_date DATE,
      ADD COLUMN IF NOT EXISTS planned_final_release_date DATE,
      ADD COLUMN IF NOT EXISTS actual_test_release_date DATE,
      ADD COLUMN IF NOT EXISTS actual_release_date DATE
  `);

  await db.query(`
    ALTER TABLE tickets
      ADD COLUMN IF NOT EXISTS release_id INTEGER REFERENCES releases(id),
      ADD COLUMN IF NOT EXISTS tester_id INTEGER REFERENCES users(id),
      ADD COLUMN IF NOT EXISTS testing_status TEXT NOT NULL DEFAULT 'Not Started',
      ADD COLUMN IF NOT EXISTS testing_notes TEXT
  `);

  // Backfill: any historical free-text version tag that has no matching release
  // row becomes a Closed release (dates unknown), then link tickets to it by name.
  await db.query(`
    INSERT INTO releases (name, status)
    SELECT DISTINCT version_release_no, 'Closed'
    FROM tickets
    WHERE version_release_no IS NOT NULL AND version_release_no <> ''
    ON CONFLICT (name) DO NOTHING
  `);
  const backfill = await db.query(`
    UPDATE tickets t SET release_id = r.id
    FROM releases r
    WHERE r.name = t.version_release_no AND t.release_id IS NULL
    RETURNING t.id
  `);
  console.log(`Backfilled release_id on ${backfill.rowCount} ticket(s).`);

  for (const name of ['Delivery Manager', 'Team Lead', 'Manager']) {
    await db.query('INSERT INTO user_types (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [name]);
  }

  console.log('releases table is ready; tickets has release_id/tester_id/testing_status/testing_notes; new user_types seeded.');
}

run()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Failed:', err);
    process.exit(1);
  });
