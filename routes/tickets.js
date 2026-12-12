const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');

// GET /api/tickets
// This route is now protected
router.get('/', auth, async (req, res) => {
  const { user, developer, status } = req.query;

  try {
    let queryText = `
      SELECT
        t.id, t.ticket_no AS "TicketNo", t.created_at AS "DateTime",
        creator.username AS "User",
        t.client AS "Client", t.description AS "Description", t.status AS "Status",
        t.cr_type AS "CRType", t.ticket_type AS "TicketType", t.radar_task_id AS "RadarTaskId",
        t.version_release_no AS "VersionReleaseNo",
        developer.username AS "Developer", t.estimated_hours AS "EstimatedHours",
        t.remarks AS "Remarks", t.pay_type AS "PayType", t.department AS "Department"
      FROM tickets t
      LEFT JOIN users creator ON t.user_id = creator.id
      LEFT JOIN users developer ON t.developer_id = developer.id
    `;

    const conditions = [];
    const values = [];
    let paramIndex = 1;

    if (user) {
      conditions.push(`creator.username = $${paramIndex++}`);
      values.push(user);
    }
    if (developer) {
      conditions.push(`developer.username = $${paramIndex++}`);
      values.push(developer);
    }
    if (status) {
      conditions.push(`t.status = $${paramIndex++}`);
      values.push(status);
    }

    if (conditions.length > 0) {
      queryText += ' WHERE ' + conditions.join(' AND ');
    }

    queryText += ' ORDER BY t.created_at DESC';

    const { rows } = await db.query(queryText, values);
    res.json({ success: true, tickets: rows });
  } catch (error) {
    console.error('Get tickets error:', error);
    res.status(500).json({ success: false, error: 'Failed to load tickets' });
  }
});

// GET /api/tickets/:id
// Get a single ticket by its database ID
router.get('/:id', auth, async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM tickets WHERE id = $1', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Ticket not found' });
    }
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Get ticket ${req.params.id} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to load ticket' });
  }
});

// Builds the next sequential reference number for a ticket type code, e.g. CR-0001.
async function generateTicketNo(code) {
  const { rows } = await db.query('SELECT ticket_no FROM tickets WHERE ticket_no LIKE $1', [`${code}-%`]);
  let maxNum = 0;
  for (const row of rows) {
    const match = /-(\d+)$/.exec(row.ticket_no || '');
    if (match) maxNum = Math.max(maxNum, parseInt(match[1], 10));
  }
  return `${code}-${String(maxNum + 1).padStart(4, '0')}`;
}

// POST /api/tickets
// Create a new ticket. The reference number (ticket_no) is always generated
// server-side from the selected ticket type's code - it is never supplied by the client.
router.post('/', auth, async (req, res) => {
  const { client, description, remarks, payType, department, status, ticketType, radarTaskId, createdForUser } = req.body;

  if (req.user.userType === 'Support Staff') {
    const settingResult = await db.query("SELECT value FROM app_settings WHERE key = 'allow_support_create_ticket'");
    const allowed = settingResult.rows.length === 0 || settingResult.rows[0].value !== 'false';
    if (!allowed) {
      return res.status(403).json({ success: false, error: 'Ticket creation has been disabled by the admin.' });
    }
  }

  if (!ticketType) {
    return res.status(400).json({ success: false, error: 'Ticket type is required.' });
  }

  try {
    const typeResult = await db.query('SELECT code, name FROM ticket_types WHERE code = $1 AND is_active = true', [ticketType]);
    if (typeResult.rows.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid or inactive ticket type.' });
    }
    const { code, name: crType } = typeResult.rows[0];

    // Owner defaults to the logged-in user; an Admin may create the ticket on behalf of a Support user.
    let userId = req.user.id;
    if (req.user.userType === 'Admin' && createdForUser) {
      const ownerResult = await db.query('SELECT id FROM users WHERE username = $1', [createdForUser]);
      if (ownerResult.rows.length === 0) {
        return res.status(400).json({ success: false, error: 'Selected support user was not found.' });
      }
      userId = ownerResult.rows[0].id;
    }

    let attempt = 0;
    while (attempt < 5) {
      attempt += 1;
      const ticketNo = await generateTicketNo(code);
      try {
        const { rows } = await db.query(
          `INSERT INTO tickets (ticket_no, user_id, client, description, status, cr_type, ticket_type, radar_task_id, remarks, pay_type, department, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
           RETURNING *`,
          [ticketNo, userId, client, description, status || 'New Request', crType, code, radarTaskId || null, remarks, payType, department]
        );
        return res.status(201).json({ success: true, ticket: rows[0] });
      } catch (error) {
        if (error.code === '23505' && attempt < 5) continue; // ticket_no collision, retry with next number
        throw error;
      }
    }
    throw new Error('Could not generate a unique ticket number.');
  } catch (error) {
    console.error('Create ticket error:', error);
    res.status(500).json({ success: false, error: 'Failed to create ticket' });
  }
});

// PUT /api/tickets/:ticketNo
// Update a ticket by its Ticket Number
router.put('/:ticketNo', auth, async (req, res) => {
  const { ticketNo } = req.params;
  const { status, version, developer, remarks, payType, department, estHours } = req.body;

  try {
    // Find developer id from username
    let developerId = null;
    if (developer) {
      const devResult = await db.query('SELECT id FROM users WHERE username = $1', [developer]);
      if (devResult.rows.length > 0) {
        developerId = devResult.rows[0].id;
      }
    }

    const { rows } = await db.query(
      `UPDATE tickets SET
         status = COALESCE($1, status),
         version_release_no = COALESCE($2, version_release_no),
         developer_id = COALESCE($3, developer_id),
         remarks = COALESCE($4, remarks),
         pay_type = COALESCE($5, pay_type),
         department = COALESCE($6, department),
         estimated_hours = COALESCE($7, estimated_hours),
         updated_at = NOW()
       WHERE ticket_no = $8 RETURNING *`,
      [status, version, developerId, remarks, payType, department, estHours, ticketNo]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Update ticket ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update ticket' });
  }
});

module.exports = router;
