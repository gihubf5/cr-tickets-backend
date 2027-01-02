const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const { requireAdmin, requireAdminOrDeliveryManager, requireAdminOrTriage } = auth;

// GET /api/tickets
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
        r.release_type AS "ReleaseType", r.planned_dev_freeze_date AS "ReleaseFreezeDate",
        developer.username AS "Developer", t.estimated_hours AS "EstimatedHours",
        tester.username AS "Tester", t.testing_notes AS "TestingNotes",
        t.overall_test_result AS "OverallTestResult", t.testing_round AS "TestingRound",
        t.hold_note AS "HoldNote", t.declined_reason AS "DeclinedReason",
        t.remarks AS "Remarks", t.pay_type AS "PayType", t.department AS "Department"
      FROM tickets t
      LEFT JOIN users creator ON t.user_id = creator.id
      LEFT JOIN users developer ON t.developer_id = developer.id
      LEFT JOIN users tester ON t.tester_id = tester.id
      LEFT JOIN releases r ON t.release_id = r.id
    `;

    const conditions = ['t.archived_at IS NULL'];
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

// GET /api/tickets/archived
// Lookup for tickets soft-archived in the database cleanup - never part of the
// live working set, so it's fetched on demand here rather than folded into the
// main list. Registered ahead of GET /:id so Express doesn't swallow "archived"
// as an :id param.
router.get('/archived', auth, requireAdmin, async (req, res) => {
  const { q } = req.query;
  try {
    let queryText = `
      SELECT
        t.id, t.ticket_no AS "TicketNo", t.created_at AS "DateTime",
        creator.username AS "User",
        t.client AS "Client", t.description AS "Description", t.status AS "Status",
        t.cr_type AS "CRType", t.ticket_type AS "TicketType", t.radar_task_id AS "RadarTaskId",
        r.name AS "VersionReleaseNo", t.release_id AS "ReleaseId",
        developer.username AS "Developer", t.archived_at AS "ArchivedAt"
      FROM tickets t
      LEFT JOIN users creator ON t.user_id = creator.id
      LEFT JOIN users developer ON t.developer_id = developer.id
      LEFT JOIN releases r ON t.release_id = r.id
      WHERE t.archived_at IS NOT NULL
    `;
    const values = [];
    if (q && q.trim()) {
      values.push(`%${q.trim()}%`);
      queryText += ` AND (t.ticket_no ILIKE $1 OR t.description ILIKE $1 OR t.client ILIKE $1 OR r.name ILIKE $1)`;
    }
    queryText += ' ORDER BY t.archived_at DESC';

    const { rows } = await db.query(queryText, values);
    res.json({ success: true, tickets: rows });
  } catch (error) {
    console.error('Get archived tickets error:', error);
    res.status(500).json({ success: false, error: 'Failed to load archived tickets' });
  }
});

// GET /api/tickets/reassignments
// Reassignment Report: every developer / release / tester change with its remark.
// Optional filters: type (Developer|Release|Tester), from / to (YYYY-MM-DD), q (text).
router.get('/reassignments', auth, requireAdminOrTriage, async (req, res) => {
  const { type, from, to, q } = req.query;
  try {
    const values = [];
    const where = [];
    if (['Developer', 'Release', 'Tester'].includes(type)) {
      values.push(type);
      where.push(`ra.change_type = $${values.length}`);
    }
    if (from) { values.push(from); where.push(`ra.changed_at >= $${values.length}::date`); }
    if (to) { values.push(to); where.push(`ra.changed_at < ($${values.length}::date + 1)`); }
    if (q && q.trim()) {
      values.push(`%${q.trim()}%`);
      const p = `$${values.length}`;
      where.push(`(t.ticket_no ILIKE ${p} OR t.client ILIKE ${p} OR ra.remark ILIKE ${p}
        OR ra.from_value ILIKE ${p} OR ra.to_value ILIKE ${p} OR u.username ILIKE ${p})`);
    }
    const { rows } = await db.query(
      `SELECT ra.id, ra.change_type AS "ChangeType", ra.from_value AS "FromValue", ra.to_value AS "ToValue",
              ra.remark AS "Remark", ra.changed_at AS "ChangedAt", u.username AS "ChangedBy",
              ra.changed_by_role AS "ChangedByRole", t.ticket_no AS "TicketNo", t.client AS "Client",
              t.status AS "CurrentStatus", r.name AS "CurrentRelease"
       FROM ticket_reassignments ra
       JOIN tickets t ON t.id = ra.ticket_id
       LEFT JOIN users u ON u.id = ra.changed_by
       LEFT JOIN releases r ON r.id = t.release_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY ra.changed_at DESC`,
      values
    );
    res.json({ success: true, reassignments: rows });
  } catch (error) {
    console.error('Get reassignments error:', error);
    res.status(500).json({ success: false, error: 'Failed to load reassignment report' });
  }
});

// GET /api/tickets/:id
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

// GET /api/tickets/:ticketNo/test-cases
router.get('/:ticketNo/test-cases', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT tc.id, tc.round AS "Round", tc.description AS "Description", tc.result AS "Result",
              tc.created_at AS "CreatedAt", u.username AS "CreatedBy"
       FROM ticket_test_cases tc
       JOIN tickets t ON tc.ticket_id = t.id
       LEFT JOIN users u ON tc.created_by = u.id
       WHERE t.ticket_no = $1
       ORDER BY tc.round, tc.id`,
      [req.params.ticketNo]
    );
    res.json({ success: true, testCases: rows });
  } catch (error) {
    console.error(`Get test cases ${req.params.ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to load test cases' });
  }
});

// GET /api/tickets/:ticketNo/activity
router.get('/:ticketNo/activity', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT al.from_status AS "FromStatus", al.to_status AS "ToStatus", al.note AS "Note",
              al.actor_role AS "ActorRole", al.created_at AS "CreatedAt", u.username AS "Actor"
       FROM ticket_activity_log al
       JOIN tickets t ON al.ticket_id = t.id
       LEFT JOIN users u ON al.actor_id = u.id
       WHERE t.ticket_no = $1
       ORDER BY al.id`,
      [req.params.ticketNo]
    );
    res.json({ success: true, activity: rows });
  } catch (error) {
    console.error(`Get activity ${req.params.ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to load activity log' });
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

// Writes one row to the ticket activity log. Fire-and-forget from the caller's
// perspective, but awaited so a failure surfaces instead of silently vanishing.
async function logActivity(ticketId, fromStatus, toStatus, note, req) {
  await db.query(
    `INSERT INTO ticket_activity_log (ticket_id, from_status, to_status, note, actor_id, actor_role)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [ticketId, fromStatus, toStatus, note || null, req.user.id, req.user.userType]
  );
}

// Reassignments (developer / release / tester) must carry a reason.
function readRemark(req) {
  const remark = typeof req.body.remark === 'string' ? req.body.remark.trim() : '';
  return remark || null;
}

async function recordReassignment(ticketId, changeType, fromValue, toValue, remark, req) {
  await db.query(
    `INSERT INTO ticket_reassignments (ticket_id, change_type, from_value, to_value, remark, changed_by, changed_by_role)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [ticketId, changeType, fromValue, toValue, remark, req.user.id, req.user.userType]
  );
}

async function loadTicketByNo(ticketNo) {
  const { rows } = await db.query('SELECT * FROM tickets WHERE ticket_no = $1', [ticketNo]);
  return rows[0] || null;
}

// POST /api/tickets
// Create a new ticket. The reference number (ticket_no) is always generated
// server-side from the selected ticket type's code. Status always starts
// 'Unassigned' - it is never accepted from the client.
router.post('/', auth, async (req, res) => {
  const { client, description, remarks, payType, department, ticketType, radarTaskId, createdForUser } = req.body;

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
           VALUES ($1, $2, $3, $4, 'Unassigned', $5, $6, $7, $8, $9, $10, NOW())
           RETURNING *`,
          [ticketNo, userId, client, description, crType, code, radarTaskId || null, remarks, payType, department]
        );
        await logActivity(rows[0].id, null, 'Unassigned', 'Ticket created', req);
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
// Narrow update for fields that are never a stage transition.
router.put('/:ticketNo', auth, async (req, res) => {
  const { ticketNo } = req.params;
  const { remarks, payType, department, radarTaskId } = req.body;
  try {
    const { rows } = await db.query(
      `UPDATE tickets SET
         remarks = COALESCE($1, remarks),
         pay_type = COALESCE($2, pay_type),
         department = COALESCE($3, department),
         radar_task_id = COALESCE($4, radar_task_id),
         updated_at = NOW()
       WHERE ticket_no = $5 RETURNING *`,
      [remarks, payType, department, radarTaskId, ticketNo]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Update ticket ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update ticket' });
  }
});

// PUT /api/tickets/:ticketNo/description
// Correcting/clarifying the original ask is a triage action, not something the
// reporter or developer should be able to silently rewrite mid-pipeline.
router.put('/:ticketNo/description', auth, requireAdminOrTriage, async (req, res) => {
  const { ticketNo } = req.params;
  const { description } = req.body;
  if (!description || !description.trim()) {
    return res.status(400).json({ success: false, error: 'Description is required.' });
  }
  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });

    const { rows } = await db.query(
      `UPDATE tickets SET description = $1, updated_at = NOW() WHERE ticket_no = $2 RETURNING *`,
      [description.trim(), ticketNo]
    );
    await logActivity(ticket.id, ticket.status, ticket.status, 'Description edited', req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Edit description ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update description' });
  }
});

// PUT /api/tickets/:ticketNo/release
// Team Lead/Admin tags an unreleased ticket to a release. Allowed whenever the
// ticket currently has no release (first tag from Unassigned, or retagging a
// ticket force-excluded from a previous release).
router.put('/:ticketNo/release', auth, requireAdminOrTriage, async (req, res) => {
  const { ticketNo } = req.params;
  const { releaseId } = req.body;
  if (!releaseId) return res.status(400).json({ success: false, error: 'releaseId is required.' });

  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (ticket.release_id) {
      return res.status(400).json({ success: false, error: 'This ticket is already tagged to a release.' });
    }

    const releaseResult = await db.query('SELECT * FROM releases WHERE id = $1', [releaseId]);
    if (releaseResult.rows.length === 0) return res.status(400).json({ success: false, error: 'Release not found.' });
    const release = releaseResult.rows[0];
    if (!['Planning', 'Active'].includes(release.status)) {
      return res.status(400).json({ success: false, error: 'This release is not open for ticket assignment.' });
    }
    if (release.planned_dev_freeze_date) {
      const todayStr = new Date().toISOString().split('T')[0];
      const freezeStr = String(release.planned_dev_freeze_date).split('T')[0];
      if (todayStr > freezeStr) {
        return res.status(400).json({ success: false, error: `This release's development freeze date (${freezeStr}) has passed.` });
      }
    }

    const newStatus = ticket.status === 'Unassigned' ? 'Version Tagged' : ticket.status;
    const { rows } = await db.query(
      `UPDATE tickets SET release_id = $1, status = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
      [releaseId, newStatus, ticket.id]
    );
    await logActivity(ticket.id, ticket.status, newStatus, `Tagged to release ${release.name}`, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Tag release ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to tag ticket to a release' });
  }
});

// POST /api/tickets/:ticketNo/decline
// Team Lead/Admin declines a ticket before it's tagged to any release.
router.post('/:ticketNo/decline', auth, requireAdminOrTriage, async (req, res) => {
  const { ticketNo } = req.params;
  const { reason } = req.body;
  if (!reason || !String(reason).trim()) {
    return res.status(400).json({ success: false, error: 'A reason is required to decline a ticket.' });
  }

  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (ticket.status !== 'Unassigned') {
      return res.status(400).json({ success: false, error: 'Only an Unassigned ticket can be declined.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET status = 'Declined', declined_reason = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [reason, ticket.id]
    );
    await logActivity(ticket.id, 'Unassigned', 'Declined', reason, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Decline ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to decline ticket' });
  }
});

// PUT /api/tickets/:ticketNo/developer
// Team Lead/Admin assigns a developer to a Version Tagged ticket.
router.put('/:ticketNo/developer', auth, requireAdminOrTriage, async (req, res) => {
  const { ticketNo } = req.params;
  const { developer } = req.body;
  if (!developer) return res.status(400).json({ success: false, error: 'developer is required.' });

  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (ticket.status !== 'Version Tagged') {
      return res.status(400).json({ success: false, error: 'Only a Version Tagged ticket can be assigned a developer.' });
    }

    const devResult = await db.query('SELECT id FROM users WHERE username = $1', [developer]);
    if (devResult.rows.length === 0) return res.status(400).json({ success: false, error: 'Developer not found.' });

    const { rows } = await db.query(
      `UPDATE tickets SET developer_id = $1, status = 'Not Estimated', updated_at = NOW() WHERE id = $2 RETURNING *`,
      [devResult.rows[0].id, ticket.id]
    );
    await logActivity(ticket.id, 'Version Tagged', 'Not Estimated', `Assigned to ${developer}`, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Assign developer ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to assign developer' });
  }
});

const REASSIGNABLE_DEV_STATUSES = ['Not Estimated', 'Estimated', 'Scheduled', 'Under Development', 'Hold', 'Development Testing In Progress'];
const DEV_STAGE_STATUSES = ['Version Tagged', ...REASSIGNABLE_DEV_STATUSES];

// PUT /api/tickets/:ticketNo/reassign-developer
// Hands an in-development ticket to another developer. Past work logs stay with
// the original developer; their current/future schedule blocks are removed so
// the new developer plans it on their own calendar.
router.put('/:ticketNo/reassign-developer', auth, requireAdminOrTriage, async (req, res) => {
  const { ticketNo } = req.params;
  const { developer } = req.body;
  const remark = readRemark(req);
  if (!developer) return res.status(400).json({ success: false, error: 'developer is required.' });
  if (!remark) return res.status(400).json({ success: false, error: 'A remark explaining the reassignment is required.' });

  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (!REASSIGNABLE_DEV_STATUSES.includes(ticket.status)) {
      return res.status(400).json({ success: false, error: `A ticket in "${ticket.status}" can't be reassigned to another developer.` });
    }

    const devResult = await db.query('SELECT id FROM users WHERE username = $1', [developer]);
    if (devResult.rows.length === 0) return res.status(400).json({ success: false, error: 'Developer not found.' });
    const newDevId = devResult.rows[0].id;
    if (newDevId === ticket.developer_id) {
      return res.status(400).json({ success: false, error: 'The ticket is already assigned to this developer.' });
    }

    const oldDev = await db.query('SELECT username FROM users WHERE id = $1', [ticket.developer_id]);
    const oldDevName = oldDev.rows[0]?.username || 'nobody';

    const removed = await db.query(
      `DELETE FROM developer_logs
       WHERE ticket_id = $1 AND developer_id = $2 AND is_leave IS NOT TRUE
         AND actual_hours IS NULL AND scheduled_start_date IS NOT NULL
         AND COALESCE(scheduled_end_date, scheduled_start_date) >= CURRENT_DATE`,
      [ticket.id, ticket.developer_id]
    );

    const newStatus = ticket.status === 'Scheduled' ? 'Estimated' : ticket.status;
    const { rows } = await db.query(
      `UPDATE tickets SET developer_id = $1, status = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
      [newDevId, newStatus, ticket.id]
    );
    const note = `Developer reassigned from ${oldDevName} to ${developer}`
      + (removed.rowCount ? ` (${removed.rowCount} upcoming schedule entr${removed.rowCount === 1 ? 'y' : 'ies'} removed)` : '');
    await logActivity(ticket.id, ticket.status, newStatus, `${note} | Remark: ${remark}`, req);
    await recordReassignment(ticket.id, 'Developer', oldDevName, developer, remark, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Reassign developer ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to reassign developer' });
  }
});

// PUT /api/tickets/:ticketNo/move-release
// Moves an already-tagged ticket to a different open release. Status is kept.
// Tickets still in development must respect the target release's freeze date.
router.put('/:ticketNo/move-release', auth, requireAdminOrTriage, async (req, res) => {
  const { ticketNo } = req.params;
  const { releaseId } = req.body;
  const remark = readRemark(req);
  if (!releaseId) return res.status(400).json({ success: false, error: 'releaseId is required.' });
  if (!remark) return res.status(400).json({ success: false, error: 'A remark explaining the move is required.' });

  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (!ticket.release_id) {
      return res.status(400).json({ success: false, error: 'This ticket is not tagged to a release yet - use Tag to Release.' });
    }
    if (['Released', 'Declined'].includes(ticket.status)) {
      return res.status(400).json({ success: false, error: `A ${ticket.status} ticket can't be moved to another release.` });
    }
    if (Number(releaseId) === ticket.release_id) {
      return res.status(400).json({ success: false, error: 'The ticket is already in this release.' });
    }

    const target = (await db.query('SELECT * FROM releases WHERE id = $1 AND archived_at IS NULL', [releaseId])).rows[0];
    if (!target) return res.status(400).json({ success: false, error: 'Release not found.' });
    if (!['Planning', 'Active'].includes(target.status)) {
      return res.status(400).json({ success: false, error: 'That release is not open for ticket assignment.' });
    }

    if (DEV_STAGE_STATUSES.includes(ticket.status) && target.planned_dev_freeze_date) {
      const todayStr = new Date().toISOString().split('T')[0];
      if (todayStr > target.planned_dev_freeze_date) {
        return res.status(400).json({ success: false, error: `Release ${target.name}'s development freeze date (${target.planned_dev_freeze_date}) has passed.` });
      }
      const lateSchedule = await db.query(
        `SELECT MAX(COALESCE(scheduled_end_date, scheduled_start_date)) AS last_day FROM developer_logs
         WHERE ticket_id = $1 AND is_leave IS NOT TRUE AND actual_hours IS NULL AND scheduled_start_date IS NOT NULL`,
        [ticket.id]
      );
      const lastDay = lateSchedule.rows[0]?.last_day;
      if (lastDay && lastDay > target.planned_dev_freeze_date) {
        return res.status(400).json({ success: false, error: `This ticket is scheduled until ${lastDay}, after release ${target.name}'s freeze date (${target.planned_dev_freeze_date}). Reschedule it first.` });
      }
    }

    const current = (await db.query('SELECT name FROM releases WHERE id = $1', [ticket.release_id])).rows[0];
    const { rows } = await db.query(
      `UPDATE tickets SET release_id = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [target.id, ticket.id]
    );
    await logActivity(ticket.id, ticket.status, ticket.status, `Moved from release ${current?.name || '?'} to ${target.name} | Remark: ${remark}`, req);
    await recordReassignment(ticket.id, 'Release', current?.name || null, target.name, remark, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Move release ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to move ticket to another release' });
  }
});

// Team Lead and Delivery Manager also take on development work themselves,
// so ownership is decided by username match, not by holding the "Developer"
// role - whoever the ticket is actually assigned to (or an Admin) can act on it.
function isOwnTicketOrAdmin(req, ticket, developerUsername) {
  return req.user.userType === 'Admin' || req.user.username === developerUsername;
}

// PUT /api/tickets/:ticketNo/estimate
// The ticket's own Developer (or Admin) sets the estimate.
router.put('/:ticketNo/estimate', auth, async (req, res) => {
  const { ticketNo } = req.params;
  const estimatedHours = Number(req.body.estimatedHours);
  if (!estimatedHours || estimatedHours <= 0) {
    return res.status(400).json({ success: false, error: 'A valid number of estimated hours is required.' });
  }

  try {
    const result = await db.query(
      `SELECT t.*, dev.username AS developer_username FROM tickets t
       LEFT JOIN users dev ON t.developer_id = dev.id WHERE t.ticket_no = $1`,
      [ticketNo]
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    const ticket = result.rows[0];

    if (!isOwnTicketOrAdmin(req, ticket, ticket.developer_username)) {
      return res.status(403).json({ success: false, error: 'Only the assigned developer can set the estimate.' });
    }
    if (ticket.status !== 'Not Estimated') {
      return res.status(400).json({ success: false, error: 'This ticket is not awaiting an estimate.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET estimated_hours = $1, status = 'Estimated', updated_at = NOW() WHERE id = $2 RETURNING *`,
      [estimatedHours, ticket.id]
    );
    await logActivity(ticket.id, 'Not Estimated', 'Estimated', `Estimated at ${estimatedHours}h`, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Set estimate ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to set estimate' });
  }
});

// POST /api/tickets/:ticketNo/hold
router.post('/:ticketNo/hold', auth, async (req, res) => {
  const { ticketNo } = req.params;
  const { note } = req.body;
  if (!note || !String(note).trim()) {
    return res.status(400).json({ success: false, error: 'A note is required to put a ticket on hold.' });
  }

  try {
    const result = await db.query(
      `SELECT t.*, dev.username AS developer_username FROM tickets t
       LEFT JOIN users dev ON t.developer_id = dev.id WHERE t.ticket_no = $1`,
      [ticketNo]
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    const ticket = result.rows[0];

    if (!isOwnTicketOrAdmin(req, ticket, ticket.developer_username)) {
      return res.status(403).json({ success: false, error: 'Only the assigned developer can hold this ticket.' });
    }
    if (ticket.status !== 'Under Development') {
      return res.status(400).json({ success: false, error: 'Only a ticket Under Development can be put on hold.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET status = 'Hold', hold_note = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [note, ticket.id]
    );
    await logActivity(ticket.id, 'Under Development', 'Hold', note, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Hold ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to hold ticket' });
  }
});

// POST /api/tickets/:ticketNo/resume
router.post('/:ticketNo/resume', auth, async (req, res) => {
  const { ticketNo } = req.params;
  try {
    const result = await db.query(
      `SELECT t.*, dev.username AS developer_username FROM tickets t
       LEFT JOIN users dev ON t.developer_id = dev.id WHERE t.ticket_no = $1`,
      [ticketNo]
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    const ticket = result.rows[0];

    if (!isOwnTicketOrAdmin(req, ticket, ticket.developer_username)) {
      return res.status(403).json({ success: false, error: 'Only the assigned developer can resume this ticket.' });
    }
    if (ticket.status !== 'Hold') {
      return res.status(400).json({ success: false, error: 'Only a ticket on Hold can be resumed.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET status = 'Under Development', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [ticket.id]
    );
    await logActivity(ticket.id, 'Hold', 'Under Development', 'Resumed', req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Resume ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to resume ticket' });
  }
});

// POST /api/tickets/:ticketNo/dev-complete
router.post('/:ticketNo/dev-complete', auth, async (req, res) => {
  const { ticketNo } = req.params;
  try {
    const result = await db.query(
      `SELECT t.*, dev.username AS developer_username FROM tickets t
       LEFT JOIN users dev ON t.developer_id = dev.id WHERE t.ticket_no = $1`,
      [ticketNo]
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    const ticket = result.rows[0];

    if (!isOwnTicketOrAdmin(req, ticket, ticket.developer_username)) {
      return res.status(403).json({ success: false, error: 'Only the assigned developer can mark this ticket complete.' });
    }
    if (!['Under Development', 'Development Testing In Progress'].includes(ticket.status)) {
      return res.status(400).json({ success: false, error: 'This ticket is not ready to move to Code Review & Merge.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET status = 'Code Review & Merge', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [ticket.id]
    );
    await logActivity(ticket.id, ticket.status, 'Code Review & Merge', 'Development marked complete', req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Dev complete ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to mark development complete' });
  }
});

// POST /api/tickets/:ticketNo/code-merged
router.post('/:ticketNo/code-merged', auth, requireAdminOrDeliveryManager, async (req, res) => {
  const { ticketNo } = req.params;
  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (ticket.status !== 'Code Review & Merge') {
      return res.status(400).json({ success: false, error: 'Only a ticket in Code Review & Merge can be marked merged.' });
    }

    const { rows } = await db.query(
      `UPDATE tickets SET status = 'Development Completed', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [ticket.id]
    );
    await logActivity(ticket.id, 'Code Review & Merge', 'Development Completed', 'Code merged', req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Code merged ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to mark code merged' });
  }
});

// PUT /api/tickets/:ticketNo/tester
router.put('/:ticketNo/tester', auth, requireAdminOrDeliveryManager, async (req, res) => {
  const { ticketNo } = req.params;
  const { tester } = req.body;
  if (!tester) return res.status(400).json({ success: false, error: 'tester is required.' });

  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (ticket.status !== 'Development Completed') {
      return res.status(400).json({ success: false, error: 'Only a Development Completed ticket can be sent for testing.' });
    }

    const testerResult = await db.query('SELECT id FROM users WHERE username = $1', [tester]);
    if (testerResult.rows.length === 0) return res.status(400).json({ success: false, error: 'Tester not found.' });

    const { rows } = await db.query(
      `UPDATE tickets SET tester_id = $1, status = 'Under Testing', testing_round = testing_round + 1, updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [testerResult.rows[0].id, ticket.id]
    );
    await logActivity(ticket.id, 'Development Completed', 'Under Testing', `Assigned to ${tester}`, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Assign tester ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to assign tester' });
  }
});

// PUT /api/tickets/:ticketNo/reassign-tester
// Hands an Under Testing ticket to a different tester within the same testing round.
router.put('/:ticketNo/reassign-tester', auth, requireAdminOrDeliveryManager, async (req, res) => {
  const { ticketNo } = req.params;
  const { tester } = req.body;
  const remark = readRemark(req);
  if (!tester) return res.status(400).json({ success: false, error: 'tester is required.' });
  if (!remark) return res.status(400).json({ success: false, error: 'A remark explaining the reassignment is required.' });

  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });
    if (ticket.status !== 'Under Testing') {
      return res.status(400).json({ success: false, error: 'Only an Under Testing ticket can be reassigned to another tester.' });
    }

    const testerResult = await db.query('SELECT id FROM users WHERE username = $1', [tester]);
    if (testerResult.rows.length === 0) return res.status(400).json({ success: false, error: 'Tester not found.' });
    if (testerResult.rows[0].id === ticket.tester_id) {
      return res.status(400).json({ success: false, error: 'The ticket is already assigned to this tester.' });
    }

    const oldTester = (await db.query('SELECT username FROM users WHERE id = $1', [ticket.tester_id])).rows[0];
    const { rows } = await db.query(
      `UPDATE tickets SET tester_id = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [testerResult.rows[0].id, ticket.id]
    );
    await logActivity(ticket.id, ticket.status, ticket.status, `Tester reassigned from ${oldTester?.username || 'nobody'} to ${tester} | Remark: ${remark}`, req);
    await recordReassignment(ticket.id, 'Tester', oldTester?.username || null, tester, remark, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Reassign tester ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to reassign tester' });
  }
});

// POST /api/tickets/:ticketNo/test-result
router.post('/:ticketNo/test-result', auth, async (req, res) => {
  const { ticketNo } = req.params;
  const { testCases, overallResult, remarks } = req.body;

  if (!['Success', 'Need Improvement', 'Failed'].includes(overallResult)) {
    return res.status(400).json({ success: false, error: 'overallResult must be Success, Need Improvement, or Failed.' });
  }
  if (!Array.isArray(testCases) || testCases.length === 0) {
    return res.status(400).json({ success: false, error: 'At least one test case is required.' });
  }
  for (const tc of testCases) {
    if (!tc.description || !['Pass', 'Fail'].includes(tc.result)) {
      return res.status(400).json({ success: false, error: 'Each test case needs a description and a Pass/Fail result.' });
    }
  }

  try {
    const ticket = await loadTicketByNo(ticketNo);
    if (!ticket) return res.status(404).json({ success: false, error: 'Ticket not found' });

    const isAssignedTester = ticket.tester_id === req.user.id;
    if (!isAssignedTester && req.user.userType !== 'Admin') {
      return res.status(403).json({ success: false, error: 'Only the assigned tester can record a testing result.' });
    }
    if (ticket.status !== 'Under Testing') {
      return res.status(400).json({ success: false, error: 'This ticket is not currently Under Testing.' });
    }

    for (const tc of testCases) {
      await db.query(
        `INSERT INTO ticket_test_cases (ticket_id, round, description, result, created_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [ticket.id, ticket.testing_round, tc.description, tc.result, req.user.id]
      );
    }

    const newStatus = overallResult === 'Success' ? 'Testing Completed' : 'Development Testing In Progress';
    const { rows } = await db.query(
      `UPDATE tickets SET status = $1, overall_test_result = $2, testing_notes = $3, updated_at = NOW()
       WHERE id = $4 RETURNING *`,
      [newStatus, overallResult, remarks || null, ticket.id]
    );
    await logActivity(ticket.id, 'Under Testing', newStatus, `Overall result: ${overallResult}${remarks ? ` - ${remarks}` : ''}`, req);
    res.json({ success: true, ticket: rows[0] });
  } catch (error) {
    console.error(`Test result ${ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to record testing result' });
  }
});

module.exports = router;
