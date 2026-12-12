const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const { requireAdmin } = auth;

// GET /api/settings
// Returns all app settings as a flat { key: value } map.
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await db.query('SELECT key, value FROM app_settings');
    const settings = {};
    rows.forEach(r => { settings[r.key] = r.value; });
    res.json({ success: true, settings });
  } catch (error) {
    console.error('Get settings error:', error);
    res.status(500).json({ success: false, error: 'Failed to load settings' });
  }
});

// PUT /api/settings/:key
router.put('/:key', auth, requireAdmin, async (req, res) => {
  const { value } = req.body;
  try {
    const { rows } = await db.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()
       RETURNING *`,
      [req.params.key, String(value)]
    );
    res.json({ success: true, setting: rows[0] });
  } catch (error) {
    console.error('Update setting error:', error);
    res.status(500).json({ success: false, error: 'Failed to update setting' });
  }
});

module.exports = router;
