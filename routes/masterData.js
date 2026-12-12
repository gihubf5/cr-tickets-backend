const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');

// GET /api/master-data
// Returns the admin-managed master lists (active entries only) plus the
// developer roster, used to populate dropdowns across the app.
router.get('/', auth, async (req, res) => {
  try {
    const [
      clientsRes,
      statusesRes,
      crTypesRes,
      versionsRes,
      userTypesRes,
      developersRes,
      ticketTypesRes,
    ] = await Promise.all([
      db.query("SELECT name FROM clients WHERE is_active = true ORDER BY name"),
      db.query("SELECT name FROM statuses WHERE is_active = true ORDER BY sort_order, name"),
      db.query("SELECT name FROM cr_types WHERE is_active = true ORDER BY name"),
      db.query("SELECT name FROM version_releases WHERE is_active = true ORDER BY name"),
      db.query("SELECT name FROM user_types WHERE is_active = true ORDER BY name"),
      db.query("SELECT username FROM users WHERE user_type = 'Developer' ORDER BY username"),
      db.query("SELECT code, name FROM ticket_types WHERE is_active = true ORDER BY name"),
    ]);

    const flatten = (rows) => rows.map(row => Object.values(row)[0]);

    const masterData = {
      clients: flatten(clientsRes.rows),
      statuses: flatten(statusesRes.rows),
      crTypes: flatten(crTypesRes.rows),
      versions: flatten(versionsRes.rows),
      userTypes: flatten(userTypesRes.rows),
      developers: flatten(developersRes.rows),
      ticketTypes: ticketTypesRes.rows.map(r => ({ code: r.code, name: r.name })),
    };

    res.json({ success: true, data: masterData });
  } catch (error) {
    console.error('Get master data error:', error);
    res.status(500).json({ success: false, error: 'Failed to load master data' });
  }
});

module.exports = router;
