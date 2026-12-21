// One-shot cleanup: keep only releases 26.141.3 (id 2, renamed from 26.141.0),
// 26.142.0 (id 5), 26.143.0 (id 23) active, and only the tickets tagged to
// them plus still-unassigned tickets. Everything else is soft-archived
// (archived_at set), never deleted, so it stays searchable via the Archive page.
require('dotenv').config();
const db = require('../db');

const KEEP_RELEASE_IDS = [2, 5, 23];

async function main() {
  await db.query('ALTER TABLE releases ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ');
  await db.query('ALTER TABLE tickets ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ');

  const before = await db.query('SELECT COUNT(*) FROM tickets WHERE archived_at IS NULL');
  const beforeReleases = await db.query('SELECT COUNT(*) FROM releases WHERE archived_at IS NULL');
  console.log(`Before: ${before.rows[0].count} active tickets, ${beforeReleases.rows[0].count} active releases`);

  const r2 = await db.query("SELECT name, release_type, status FROM releases WHERE id = 2");
  if (r2.rows[0] && r2.rows[0].name === '26.141.0') {
    await db.query(
      "UPDATE releases SET name = '26.141.3', release_type = 'Patch', status = 'Released' WHERE id = 2"
    );
    console.log('Renamed release id 2: 26.141.0 -> 26.141.3 (Patch, Released)');
  } else {
    console.log(`Skipped rename for release id 2 - current name is "${r2.rows[0]?.name}", not "26.141.0" (already applied?)`);
  }

  await db.query("UPDATE releases SET status = 'Active' WHERE id = 5 AND status != 'Active'");
  console.log('Release id 5 (26.142.0) status set to Active');

  const archivedReleases = await db.query(
    `UPDATE releases SET archived_at = NOW()
     WHERE id NOT IN (${KEEP_RELEASE_IDS.join(',')}) AND archived_at IS NULL
     RETURNING id, name`
  );
  console.log(`Archived ${archivedReleases.rowCount} releases:`, archivedReleases.rows.map(r => r.name));

  const archivedTickets = await db.query(
    `UPDATE tickets SET archived_at = NOW()
     WHERE (release_id IS NULL OR release_id NOT IN (${KEEP_RELEASE_IDS.join(',')}))
       AND status != 'Unassigned'
       AND archived_at IS NULL
     RETURNING id`
  );
  console.log(`Archived ${archivedTickets.rowCount} tickets`);

  const after = await db.query('SELECT COUNT(*) FROM tickets WHERE archived_at IS NULL');
  const afterReleases = await db.query('SELECT COUNT(*) FROM releases WHERE archived_at IS NULL');
  console.log(`After: ${after.rows[0].count} active tickets, ${afterReleases.rows[0].count} active releases`);

  const keptReleases = await db.query(
    `SELECT id, name, release_type, status FROM releases WHERE id = ANY($1) ORDER BY id`,
    [KEEP_RELEASE_IDS]
  );
  console.log('Kept releases:', keptReleases.rows);

  process.exit(0);
}

main().catch(err => {
  console.error('Cleanup failed:', err);
  process.exit(1);
});
