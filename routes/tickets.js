const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const { requireAdminOrDeliveryManager } = auth;

// GET /api/tickets
// This route is now protected
router.get('/', auth, async (req, res) => {
  const { user, developer, status, tester } = req.query;

  try {
    let queryText = `
      SELECT
        t.id, t.ticket_no AS "TicketNo", t.created_at AS "DateTime",
        creator.username AS "User",
        t.client AS "Client", t.description AS "Description", t.status AS "Status",
        t.cr_type AS "CRType", t.ticket_type AS "TicketType", t.radar_task_id AS "RadarTaskId",
        r.name AS "VersionReleaseNo", t.release_id AS "ReleaseId", r.status AS "ReleaseStatus",
        developer.username AS "Developer", t.estimated_hours AS "EstimatedHours",
        tester.username AS "Tester", t.testing_status AS "TestingStatus", t.testing_notes AS "TestingNotes",
        t.remarks AS "Remarks", t.pay_type AS "PayType", t.department AS "Department"
      FROM tickets t
      LEFT JOIN users creator ON t.user_id = creator.id
      LEFT JOIN users developer ON t.developer_id = developer.id
      LEFT JOIN users tester ON t.tester_id = tester.id
      LEFT JOIN releases r ON t.release_id = r.id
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
    if (tester) {
      conditions.push(`tester.username = $${paramIndex++}`);
      values.push(tester);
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
  const { status, developer, remarks, payType, department, estHours } = req.body;
  const releaseId = req.body.releaseId;
  const tester = req.body.tester;

  try {
    const ticketResult = await db.query('SELECT * FROM tickets WHERE ticket_no = $1', [ticketNo]);
    if (ticketResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    const ticket = ticketResult.rows[0];

    // Find developer id from username
    let developerId = null;
    if (developer) {
      const devResult = await db.query('SELECT id FROM users WHERE username = $1', [developer]);
      if (devResult.rows.length > 0) {
        developerId = devResult.rows[0].id;
      }
    }

    // R1 - a ticket's release can only be set/changed while that release is open for scope.
    let finalReleaseId = ticket.release_id;
    if (releaseId !== undefined && Number(releaseId) !== ticket.release_id) {
      if (!['Admin', 'Team Lead'].includes(req.user.userType)) {
        return res.status(403).json({ success: false, error: 'Only Admin or Team Lead can tag a ticket to a release.' });
      }
      if (releaseId === null || releaseId === '') {
        finalReleaseId = null;
      } else {
        const releaseResult = await db.query('SELECT status FROM releases WHERE id = $1', [releaseId]);
        if (releaseResult.rows.length === 0) {
          return res.status(400).json({ success: false, error: 'Release not found.' });
        }
        if (!['Planning', 'Active'].includes(releaseResult.rows[0].status)) {
          return res.status(400).json({ success: false, error: 'This release is not open for ticket assignment.' });
        }
        finalReleaseId = releaseId;
      }
    }

    // R2 - a tester can only be assigned once the ticket has a release that's Active or in Test Release.
    let testerId = ticket.tester_id;
    if (tester !== undefined) {
      if (!['Admin', 'Delivery Manager'].includes(req.user.userType)) {
        return res.status(403).json({ success: false, error: 'Only Admin or Delivery Manager can assign a tester.' });
      }
      if (tester === null || tester === '') {
        testerId = null;
      } else {
        if (!finalReleaseId) {
          return res.status(400).json({ success: false, error: 'Assign this ticket to a release before assigning a tester.' });
        }
        const releaseResult = await db.query('SELECT status FROM releases WHERE id = $1', [finalReleaseId]);
        if (!['Active', 'Test Release'].includes(releaseResult.rows[0]?.status)) {
          return res.status(400).json({ success: false, error: 'Testers can only be assigned while the release is Active or in Test Release.' });
        }
        const testerResult = await db.query('SELECT id FROM users WHERE username = $1', [tester]);
        if (testerResult.rows.length === 0) {
          return res.status(400).json({ success: false, error: 'Tester not found.' });
        }
        testerId = testerResult.rows[0].id;
      }
    }

    const { rows } = await db.query(
      `UPDATE tickets SET
         status = COALESCE($1, status),
         release_id = $2,
         developer_id = COALESCE($3, developer_id),
         tester_id = $4,
         remarks = COALESCE($5, remarks),
         pay_type = COALESCE($6, pay_type),
         department = COALESCE($7, department),
         estimated_hours = COALESCE($8, estimated_hours),
         updated_at = NOW()
       WHERE ticket_no = $9 RETURNING *`,
      [status, finalReleaseId, developerId, testerId, remarks, payType, department, estHours, ticketNo]
    );
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Update ticket ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update ticket' });
  }
});

// PUT /api/tickets/:ticketNo/testing
// The assigned tester (or Admin) records a QA result.
router.put('/:ticketNo/testing', auth, async (req, res) => {
  const { ticketNo } = req.params;
  const { testingStatus, testingNotes } = req.body;

  if (!['Passed', 'Failed'].includes(testingStatus)) {
    return res.status(400).json({ success: false, error: 'Testing status must be Passed or Failed.' });
  }

  try {
    const ticketResult = await db.query('SELECT tester_id FROM tickets WHERE ticket_no = $1', [ticketNo]);
    if (ticketResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });

    const isAssignedTester = ticketResult.rows[0].tester_id === req.user.id;
    if (!isAssignedTester && req.user.userType !== 'Admin') {
      return res.status(403).json({ success: false, error: 'Only the assigned tester can record a testing result.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET testing_status = $1, testing_notes = COALESCE($2, testing_notes), updated_at = NOW()
       WHERE ticket_no = $3 RETURNING *`,
      [testingStatus, testingNotes, ticketNo]
    );
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Update testing result ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update testing result' });
  }
});

// POST /api/tickets/:ticketNo/approve-release
// Delivery Manager ships this ticket individually once its test has passed.
router.post('/:ticketNo/approve-release', auth, requireAdminOrDeliveryManager, async (req, res) => {
  const { ticketNo } = req.params;
  try {
    const ticketResult = await db.query(
      `SELECT t.release_id, r.status AS release_status FROM tickets t
       LEFT JOIN releases r ON t.release_id = r.id WHERE t.ticket_no = $1`,
      [ticketNo]
    );
    if (ticketResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (ticketResult.rows[0].release_status !== 'Test Release') {
      return res.status(400).json({ success: false, error: 'This ticket\'s release is not currently in Test Release.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET status = 'Released', updated_at = NOW() WHERE ticket_no = $1 RETURNING *`,
      [ticketNo]
    );
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Approve release for ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to approve ticket for release' });
  }
});

// POST /api/tickets/:ticketNo/send-back
// Delivery Manager sends a failed ticket back to the developer for changes.
router.post('/:ticketNo/send-back', auth, requireAdminOrDeliveryManager, async (req, res) => {
  const { ticketNo } = req.params;
  try {
    const ticketResult = await db.query(
      `SELECT t.release_id, r.status AS release_status FROM tickets t
       LEFT JOIN releases r ON t.release_id = r.id WHERE t.ticket_no = $1`,
      [ticketNo]
    );
    if (ticketResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (ticketResult.rows[0].release_status !== 'Test Release') {
      return res.status(400).json({ success: false, error: 'This ticket\'s release is not currently in Test Release.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET status = 'Under Development', testing_status = 'Not Started', updated_at = NOW()
       WHERE ticket_no = $1 RETURNING *`,
      [ticketNo]
    );
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Send back ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to send ticket back to the developer' });
  }
});

module.exports = router;
