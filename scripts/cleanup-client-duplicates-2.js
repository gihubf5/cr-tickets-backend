// Second round of Client master dedup, confirmed with the user per-group
// (unlike round 1's exact-text matches, these are real naming variants of
// the same client that didn't text-match at all, so they needed a human to
// confirm rather than being auto-detected):
//   - "Hopinz" / "Hopinz Supermarket(52095-CR)-Report" -> "Hopinz Supermarket LLC"
//   - "Al hajis Oman" -> "Al Hajis Perfumes Oman" (the Oman entity, distinct
//     from the UAE "Al Hajis Perfumes" - confirmed NOT a duplicate of that one)
require('dotenv').config();
const db = require('../db');

const DUPLICATE_GROUPS = [
  { keep: 'Hopinz Supermarket LLC', variants: ['Hopinz', 'Hopinz Supermarket(52095-CR)-Report'] },
  { keep: 'Al Hajis Perfumes Oman', variants: ['Al hajis Oman'] },
];

async function main() {
  for (const { keep, variants } of DUPLICATE_GROUPS) {
    for (const variant of variants) {
      const ticketUpdate = await db.query('UPDATE tickets SET client = $1 WHERE client = $2 RETURNING id', [keep, variant]);
      const clientDelete = await db.query('DELETE FROM clients WHERE name = $1 RETURNING id', [variant]);
      console.log(`"${variant}" -> "${keep}": repointed ${ticketUpdate.rowCount} tickets, removed ${clientDelete.rowCount} client row(s)`);
    }
  }

  const remaining = await db.query('SELECT COUNT(*) FROM clients');
  console.log(`Clients remaining: ${remaining.rows[0].count}`);

  process.exit(0);
}

main().catch(err => {
  console.error('Client cleanup failed:', err);
  process.exit(1);
});
