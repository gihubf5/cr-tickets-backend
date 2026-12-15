const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');

// GET /api/dev-logs
router.get('/', auth, async (req, res) => {
  const { developer } = req.query;
  try {
    let query = `
      SELECT
        dl.id AS "LogID", dl.log_date AS "Date", u.username AS "Developer",
        CASE WHEN dl.is_leave THEN 'LEAVE' ELSE t.ticket_no END AS "TicketNo",
        dl.is_leave AS "IsLeave",
        dl.scheduled_start_date AS "ScheduledStart", dl.scheduled_end_date AS "ScheduledEnd",
        dl.estimated_hours AS "EstimatedHours", dl.actual_hours AS "ActualHours",
        dl.notes AS "Notes", dl.status AS "Status"
      FROM developer_logs dl
      JOIN users u ON dl.developer_id = u.id
      LEFT JOIN tickets t ON dl.ticket_id = t.id
    `;
    const values = [];
    if (developer) {
      query += ' WHERE u.username = $1';
      values.push(developer);
    }
    query += ' ORDER BY dl.log_date DESC';

    const { rows } = await db.query(query, values);
    res.json({ success: true, logs: rows });
  } catch (error) {
    console.error('Get developer logs error:', error);
    res.status(500).json({ success: false, error: 'Failed to load developer logs' });
  }
});

// POST /api/dev-logs/schedule
router.post('/schedule', auth, async (req, res) => {
  const { ticketNo, developer, startDate, endDate, estHours, notes, status } = req.body;
  try {
    const devResult = await db.query('SELECT id FROM users WHERE username = $1', [developer]);
    if (devResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Developer not found' });
    const developerId = devResult.rows[0].id;

    let ticketId = null;
    if (ticketNo && ticketNo !== 'LEAVE') {
      const ticketResult = await db.query('SELECT id FROM tickets WHERE ticket_no = $1', [ticketNo]);
      if (ticketResult.rows.length > 0) ticketId = ticketResult.rows[0].id;
    }

    const { rows } = await db.query(
      `INSERT INTO developer_logs (log_date, developer_id, ticket_id, is_leave, scheduled_start_date, scheduled_end_date, estimated_hours, notes, status)
       VALUES (NOW(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [developerId, ticketId, ticketNo === 'LEAVE', startDate, endDate, estHours || 0, notes, status || 'Scheduled']
    );
    res.status(201).json({ success: true, logId: rows[0].id });
  } catch (error) {
    console.error('Create schedule error:', error);
    res.status(500).json({ success: false, error: 'Failed to create schedule' });
  }
});

// PUT /api/dev-logs/schedule/:id
router.put('/schedule/:id', auth, async (req, res) => {
  const { id } = req.params;
  const { startDate, endDate, estimatedHours, notes, status } = req.body;
  try {
    if (['Approved', 'Rejected'].includes(status)) {
      const existing = await db.query('SELECT is_leave FROM developer_logs WHERE id = $1', [id]);
      const isLeaveApproval = existing.rows.length > 0 && existing.rows[0].is_leave;
      if (isLeaveApproval && !['Admin', 'Team Lead'].includes(req.user.userType)) {
        return res.status(403).json({ success: false, error: 'Only Admin or Team Lead can approve or reject leave.' });
      }
    }

    const { rows } = await db.query(
      `UPDATE developer_logs SET
         scheduled_start_date = COALESCE($1, scheduled_start_date),
         scheduled_end_date = COALESCE($2, scheduled_end_date),
         estimated_hours = COALESCE($3, estimated_hours),
         notes = COALESCE($4, notes),
         status = COALESCE($5, status)
       WHERE id = $6 RETURNING id`,
      [startDate, endDate, estimatedHours, notes, status, id]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, error: 'Schedule not found' });
    res.json({ success: true });
  } catch (error) {
    console.error(`Update schedule ${id} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update schedule' });
  }
});

// DELETE /api/dev-logs/schedule/:id
router.delete('/schedule/:id', auth, async (req, res) => {
  try {
    const result = await db.query('DELETE FROM developer_logs WHERE id = $1', [req.params.id]);
    if (result.rowCount === 0) return res.status(404).json({ success: false, error: 'Schedule not found' });
    res.json({ success: true });
  } catch (error) {
    console.error(`Delete schedule ${req.params.id} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to delete schedule' });
  }
});

// POST /api/dev-logs/work
router.post('/work', auth, async (req, res) => {
  const { ticketNo, developer, date, hours, status, description } = req.body;
  try {
    const devResult = await db.query('SELECT id FROM users WHERE username = $1', [developer]);
    if (devResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Developer not found' });
    const developerId = devResult.rows[0].id;

    let ticketId = null;
    if (ticketNo) {
      const ticketResult = await db.query('SELECT id FROM tickets WHERE ticket_no = $1', [ticketNo]);
      if (ticketResult.rows.length > 0) ticketId = ticketResult.rows[0].id;
    }

    const { rows } = await db.query(
      `INSERT INTO developer_logs (log_date, developer_id, ticket_id, actual_hours, notes, status)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [date, developerId, ticketId, hours, description, status || 'In Progress']
    );

    // Also update ticket status if provided
    if (ticketId && status) {
      await db.query('UPDATE tickets SET status = $1, updated_at = NOW() WHERE id = $2', [status, ticketId]);
    }

    res.status(201).json({ success: true, logId: rows[0].id });
  } catch (error) {
    console.error('Log work error:', error);
    res.status(500).json({ success: false, error: 'Failed to log work' });
  }
});

module.exports = router;