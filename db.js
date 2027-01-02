const { Pool, types } = require('pg');
require('dotenv').config();

// Return DATE columns as plain 'YYYY-MM-DD' strings. pg's default turns them into
// JS Date objects at server-local midnight, which breaks string comparisons
// (String(date) is "Thu Jan 07 2027 ...", not ISO) and shifts dates by the
// server's timezone offset when serialized to JSON.
types.setTypeParser(1082, value => value);

const pool = new Pool({
  user: process.env.PG_USER,
  host: process.env.PG_HOST,
  database: process.env.PG_DATABASE,
  password: process.env.PG_PASSWORD,
  port: Number(process.env.PG_PORT || 5432),
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
});

module.exports = {
  query: (text, params) => pool.query(text, params),
};
