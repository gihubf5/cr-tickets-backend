// One-time setup: creates the master-data tables (idempotent) and seeds them
// from known values + whatever distinct values already exist in tickets/users.
// Run with: node scripts/create-master-tables.js
const db = require('../db');

const STATUSES = [
  'New Request',
  'Documentation Pending',
  'Approved for Development',
  'Under Development',
  'Code Review / Merge Queue',
  'Under Testing',
  'Released',
  'Rejected',
  'Hold',
  'Internal Review Pending',
  'Client Discussion Pending',
];

const USER_TYPES = ['Admin', 'Developer', 'Support Staff', 'HR'];
const CR_TYPES = ['Product Tuning', 'Customer Change'];

async function run() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS user_types (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS clients (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS statuses (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS cr_types (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS version_releases (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  console.log('Tables created (or already existed).');

  for (const name of USER_TYPES) {
    await db.query('INSERT INTO user_types (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [name]);
  }
  await db.query(`
    INSERT INTO user_types (name)
    SELECT DISTINCT user_type FROM users WHERE user_type IS NOT NULL AND user_type <> ''
    ON CONFLICT (name) DO NOTHING
  `);

  for (const name of CR_TYPES) {
    await db.query('INSERT INTO cr_types (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [name]);
  }
  await db.query(`
    INSERT INTO cr_types (name)
    SELECT DISTINCT cr_type FROM tickets WHERE cr_type IS NOT NULL AND cr_type <> ''
    ON CONFLICT (name) DO NOTHING
  `);

  for (let i = 0; i < STATUSES.length; i++) {
    await db.query(
      'INSERT INTO statuses (name, sort_order) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING',
      [STATUSES[i], i]
    );
  }
  await db.query(`
    INSERT INTO statuses (name, sort_order)
    SELECT DISTINCT status, 999 FROM tickets WHERE status IS NOT NULL AND status <> ''
    ON CONFLICT (name) DO NOTHING
  `);

  await db.query("INSERT INTO clients (name) VALUES ('F5') ON CONFLICT (name) DO NOTHING");
  await db.query(`
    INSERT INTO clients (name)
    SELECT DISTINCT client FROM tickets WHERE client IS NOT NULL AND client <> ''
    ON CONFLICT (name) DO NOTHING
  `);

  await db.query(`
    INSERT INTO version_releases (name)
    SELECT DISTINCT version_release_no FROM tickets WHERE version_release_no IS NOT NULL AND version_release_no <> ''
    ON CONFLICT (name) DO NOTHING
  `);

  console.log('Seed data inserted.');

  const counts = await Promise.all(
    ['user_types', 'clients', 'statuses', 'cr_types', 'version_releases'].map(async t => {
      const r = await db.query(`SELECT COUNT(*) FROM ${t}`);
      return `${t}: ${r.rows[0].count}`;
    })
  );
  console.log(counts.join('\n'));
}

run()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Failed:', err);
    process.exit(1);
  });
