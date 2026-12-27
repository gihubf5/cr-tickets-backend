const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const { requireAdmin } = auth;

// Whitelisted URL segment -> real table name (table names can't be parameterized in pg).
const TABLES = {
  'user-types': 'user_types',
  clients: 'clients',
  'cr-types': 'cr_types',
  'ticket-types': 'ticket_types',
};

// Tables that also carry a short `code` column alongside `name`.
const CODE_TABLES = new Set(['ticket_types']);

function resolveTable(req, res) {
  const table = TABLES[req.params.type];
  if (!table) {
    res.status(404).json({ success: false, error: `Unknown master type: ${req.params.type}` });
    return null;
  }
  return table;
}

// GET /api/masters/:type
router.get('/:type', auth, async (req, res) => {
  const table = resolveTable(req, res);
  if (!table) return;

  try {
    const { rows } = await db.query(`SELECT * FROM ${table} ORDER BY name`);
    res.json({ success: true, entries: rows });
  } catch (error) {
    console.error(`Get ${table} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to load master data' });
  }
});

// Everyone creates tickets, and the client textbox there lets you add a
// brand-new client on the fly - that one type is open to any authenticated
// user. Every other master type (and editing/deleting clients) stays admin-only.
function requireAdminUnlessNewClient(req, res, next) {
  if (req.params.type === 'clients') return next();
  return requireAdmin(req, res, next);
}

// POST /api/masters/:type
router.post('/:type', auth, requireAdminUnlessNewClient, async (req, res) => {
  const table = resolveTable(req, res);
  if (!table) return;

  const { name, code } = req.body;
  if (!name || !String(name).trim()) {
    return res.status(400).json({ success: false, error: 'Name is required.' });
  }
  if (CODE_TABLES.has(table) && (!code || !String(code).trim())) {
    return res.status(400).json({ success: false, error: 'Code is required.' });
  }

  try {
    const { rows } = CODE_TABLES.has(table)
      ? await db.query(
          `INSERT INTO ${table} (code, name) VALUES ($1, $2) RETURNING *`,
          [String(code).trim().toUpperCase(), String(name).trim()]
        )
      : await db.query(
          `INSERT INTO ${table} (name) VALUES ($1) RETURNING *`,
          [String(name).trim()]
        );
    res.status(201).json({ success: true, entry: rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ success: false, error: 'This value already exists.' });
    }
    console.error(`Create ${table} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to create entry' });
  }
});

// PUT /api/masters/:type/:id
router.put('/:type/:id', auth, requireAdmin, async (req, res) => {
  const table = resolveTable(req, res);
  if (!table) return;

  const { name, isActive, code } = req.body;

  try {
    const { rows } = CODE_TABLES.has(table)
      ? await db.query(
          `UPDATE ${table} SET
             name = COALESCE($1, name),
             code = COALESCE($2, code),
             is_active = COALESCE($3, is_active),
             updated_at = NOW()
           WHERE id = $4 RETURNING *`,
          [
            name ? String(name).trim() : null,
            code ? String(code).trim().toUpperCase() : null,
            isActive === undefined ? null : isActive,
            req.params.id,
          ]
        )
      : await db.query(
          `UPDATE ${table} SET
             name = COALESCE($1, name),
             is_active = COALESCE($2, is_active),
             updated_at = NOW()
           WHERE id = $3 RETURNING *`,
          [name ? String(name).trim() : null, isActive === undefined ? null : isActive, req.params.id]
        );
    if (rows.length === 0) return res.status(404).json({ success: false, error: 'Entry not found' });
    res.json({ success: true, entry: rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ success: false, error: 'This value already exists.' });
    }
    console.error(`Update ${table} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update entry' });
  }
});

// DELETE /api/masters/:type/:id
router.delete('/:type/:id', auth, requireAdmin, async (req, res) => {
  const table = resolveTable(req, res);
  if (!table) return;

  try {
    const { rows } = await db.query(`DELETE FROM ${table} WHERE id = $1 RETURNING id`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, error: 'Entry not found' });
    res.json({ success: true });
  } catch (error) {
    console.error(`Delete ${table} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to delete entry' });
  }
});

module.exports = router;
