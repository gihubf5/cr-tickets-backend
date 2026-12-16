const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');

async function logActivity(ticketId, fromStatus, toStatus, note, req) {
  await db.query(
    `INSERT INTO ticket_activity_log (ticket_id, from_status, to_status, note, actor_id, actor_role)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [ticketId, fromStatus, toStatus, note || null, req.user.id, req.user.userType]
  );
}

// Rejects scheduling a release-tagged ticket past that release's development
// freeze date. Returns an error string, or null if OK.
async function checkFreezeDate(ticketId, endDate) {
  if (!ticketId || !endDate) return null;
  const { rows } = await db.query(
    `SELECT r.planned_dev_freeze_date AS freeze FROM tickets t
     LEFT JOIN releases r ON t.release_id = r.id WHERE t.id = $1`,
    [ticketId]
  );
  const freeze = rows[0]?.freeze;
  if (freeze && new Date(endDate) > new Date(freeze)) {
    return `Cannot schedule past this release's development freeze date (${String(freeze).split('T')[0]}).`;
  }
  return null;
}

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

    let ticket = null;
    if (ticketNo && ticketNo !== 'LEAVE') {
      const ticketResult = await db.query('SELECT * FROM tickets WHERE ticket_no = $1', [ticketNo]);
      ticket = ticketResult.rows[0] || null;

      if (ticket) {
        const freezeError = await checkFreezeDate(ticket.id, endDate);
        if (freezeError) return res.status(400).json({ success: false, error: freezeError });
      }
    }

    const { rows } = await db.query(
      `INSERT INTO developer_logs (log_date, developer_id, ticket_id, is_leave, scheduled_start_date, scheduled_end_date, estimated_hours, notes, status)
       VALUES (NOW(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [developerId, ticket?.id || null, ticketNo === 'LEAVE', startDate, endDate, estHours || 0, notes, status || 'Scheduled']
    );

    // First time this ticket is scheduled, Estimated -> Scheduled.
    if (ticket && ticket.status === 'Estimated') {
      await db.query(`UPDATE tickets SET status = 'Scheduled', updated_at = NOW() WHERE id = $1`, [ticket.id]);
      await logActivity(ticket.id, 'Estimated', 'Scheduled', `Scheduled ${startDate} to ${endDate}`, req);
    }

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
    const existing = await db.query('SELECT is_leave, ticket_id FROM developer_logs WHERE id = $1', [id]);
    if (existing.rows.length === 0) return res.status(404).json({ success: false, error: 'Schedule not found' });

    if (['Approved', 'Rejected'].includes(status)) {
      const isLeaveApproval = existing.rows[0].is_leave;
      if (isLeaveApproval && !['Admin', 'Team Lead'].includes(req.user.userType)) {
        return res.status(403).json({ success: false, error: 'Only Admin or Team Lead can approve or reject leave.' });
      }
    }

    if (endDate && existing.rows[0].ticket_id) {
      const freezeError = await checkFreezeDate(existing.rows[0].ticket_id, endDate);
      if (freezeError) return res.status(400).json({ success: false, error: freezeError });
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
// Status is never accepted from the client - logging the first entry for a
// ticket automatically moves it from Scheduled/Hold into Under Development.
router.post('/work', auth, async (req, res) => {
  const { ticketNo, developer, date, hours, description, status } = req.body;
  try {
    const devResult = await db.query('SELECT id FROM users WHERE username = $1', [developer]);
    if (devResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Developer not found' });
    const developerId = devResult.rows[0].id;

    let ticket = null;
    if (ticketNo) {
      const ticketResult = await db.query('SELECT * FROM tickets WHERE ticket_no = $1', [ticketNo]);
      ticket = ticketResult.rows[0] || null;
    }

    // A ticket-tied log no longer carries a hand-picked ticket status - the
    // ticket's own ticket pipeline status is derived automatically below.
    // A general (no-ticket) log keeps its own free-form In Progress/Completed status.
    const logStatus = ticketNo ? 'Logged' : (status || 'In Progress');
    const { rows } = await db.query(
      `INSERT INTO developer_logs (log_date, developer_id, ticket_id, actual_hours, notes, status)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [date, developerId, ticket?.id || null, hours, description, logStatus]
    );

    if (ticket && ['Scheduled', 'Hold'].includes(ticket.status)) {
      await db.query(`UPDATE tickets SET status = 'Under Development', updated_at = NOW() WHERE id = $1`, [ticket.id]);
      await logActivity(ticket.id, ticket.status, 'Under Development', `Work logged: ${hours}h`, req);
    }

    res.status(201).json({ success: true, logId: rows[0].id });
  } catch (error) {
    console.error('Log work error:', error);
    res.status(500).json({ success: false, error: 'Failed to log work' });
  }
});

module.exports = router;
