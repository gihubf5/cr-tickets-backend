// Third round of Client master dedup, found via a fuzzy-similarity scan over
// all remaining clients (Levenshtein + token overlap) and confirmed group by
// group with the user - unlike rounds 1-2 these names don't share enough
// text to text-match, so they needed both the scan and a human to confirm:
//   - "Coral uae and oman" -> "Coral Perfumes Industries LLC- UAE"
//   - bare "VPERFUMES" -> "VPerfumes - UAE" (kept "Vperfumes - Sunglass" separate)
//   - "Al Khateem Group" -> "Al Khateem Group of Companies"
//   - "BAZAR DISCOUNT CENTER- Al Warda Al Taybah Perfumes" -> "AL WARDA AL TAYBAH PERFUMES"
//   - "Al Sadaf Fashions" / "SADAF NMC" -> "AL SADAF- Main Branch -Near NMC"
require('dotenv').config();
const db = require('../db');

const DUPLICATE_GROUPS = [
  { keep: 'VPerfumes - UAE', variants: ['VPERFUMES'] },
  { keep: 'Coral Perfumes Industries LLC- UAE', variants: ['Coral uae and oman'] },
  { keep: 'Al Khateem Group of Companies', variants: ['Al Khateem Group'] },
  { keep: 'AL WARDA AL TAYBAH PERFUMES', variants: ['BAZAR DISCOUNT CENTER- Al Warda Al Taybah Perfumes'] },
  { keep: 'AL SADAF- Main Branch -Near NMC', variants: ['Al Sadaf Fashions', 'SADAF NMC'] },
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
