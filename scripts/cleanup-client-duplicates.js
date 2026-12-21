// One-shot cleanup: the Client master already has a plain UNIQUE(name)
// constraint, but it's case/whitespace-sensitive, so "Spicy Flour",
// "Spicy Flour " and "SPICY FLOUR" all slipped in as separate rows. This
// merges every known exact duplicate (same text once trimmed/case-folded)
// onto whichever variant has the most tickets, repoints those tickets'
// free-text client field, deletes the now-unused duplicate rows, and adds a
// case-insensitive unique index so new duplicates can't be created going
// forward (matches is_active's effect but at the uniqueness layer). Does not
// touch distinct-but-similar client names (e.g. "Al Hajis Perfumes" vs
// "Al Hajis Perfumes Oman") - those are different real clients, not dupes.
require('dotenv').config();
const db = require('../db');

const DUPLICATE_GROUPS = [
  { keep: 'GrandEmirates', variants: ['GrandEmirates\n'] },
  { keep: 'Spicy Flour', variants: ['Spicy Flour '] },
  { keep: 'VPERFUMES', variants: ['Vperfumes', 'VPERFUMES '] },
];

async function main() {
  for (const { keep, variants } of DUPLICATE_GROUPS) {
    for (const variant of variants) {
      const ticketUpdate = await db.query('UPDATE tickets SET client = $1 WHERE client = $2 RETURNING id', [keep, variant]);
      const clientDelete = await db.query('DELETE FROM clients WHERE name = $1 RETURNING id', [variant]);
      console.log(`"${variant}" -> "${keep}": repointed ${ticketUpdate.rowCount} tickets, removed ${clientDelete.rowCount} client row(s)`);
    }
  }

  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS clients_name_ci_unique ON clients (LOWER(TRIM(name)))`);
  console.log('Added case-insensitive unique index on clients(name)');

  const remaining = await db.query('SELECT COUNT(*) FROM clients');
  console.log(`Clients remaining: ${remaining.rows[0].count}`);

  process.exit(0);
}

main().catch(err => {
  console.error('Client cleanup failed:', err);
  process.exit(1);
});
