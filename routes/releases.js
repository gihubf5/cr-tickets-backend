const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const { requireAdmin, requireAdminOrDeliveryManager, requireAdminOrTeamLead } = auth;

// Ordered low-to-high; each provided date must not be before the previous provided one.
// Development Start Date was dropped - users can't fill it in meaningfully.
const DATE_FIELDS_IN_ORDER = [
  ['plannedDevFreezeDate', 'planned_dev_freeze_date'],
  ['plannedMergeReviewStartDate', 'planned_merge_review_start_date'],
  ['plannedTestReleaseDate', 'planned_test_release_date'],
  ['plannedFinalReleaseDate', 'planned_final_release_date'],
];

function validateDateOrder(body) {
  let prev = null;
  for (const [key] of DATE_FIELDS_IN_ORDER) {
    const value = body[key];
    if (!value) continue;
    if (prev && new Date(value) < new Date(prev)) {
      return 'Planned dates must be in order: Dev Freeze ≤ Merge/Review Start ≤ Test Release ≤ Final Release.';
    }
    prev = value;
  }
  return null;
}

// GET /api/releases
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT r.*,
        COUNT(t.id) AS total_tickets,
        COUNT(t.id) FILTER (WHERE t.status NOT IN ('Testing Completed', 'Released')) AS open_tickets
      FROM releases r
      LEFT JOIN tickets t ON t.release_id = r.id
      WHERE r.archived_at IS NULL
      GROUP BY r.id
      ORDER BY r.planned_final_release_date NULLS LAST, r.created_at DESC
    `);
    res.json({ success: true, releases: rows });
  } catch (error) {
    console.error('Get releases error:', error);
    res.status(500).json({ success: false, error: 'Failed to load releases' });
  }
});

// GET /api/releases/:id
router.get('/:id', auth, async (req, res) => {
  try {
    const releaseResult = await db.query('SELECT * FROM releases WHERE id = $1', [req.params.id]);
    if (releaseResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Release not found' });

    const ticketsResult = await db.query(
      `SELECT t.ticket_no AS "TicketNo", t.description AS "Description", t.status AS "Status",
              t.ticket_type AS "TicketType", developer.username AS "Developer",
              tester.username AS "Tester", t.overall_test_result AS "OverallTestResult", t.testing_notes AS "TestingNotes",
              t.estimated_hours AS "EstimatedHours"
       FROM tickets t
       LEFT JOIN users developer ON t.developer_id = developer.id
       LEFT JOIN users tester ON t.tester_id = tester.id
       WHERE t.release_id = $1
       ORDER BY t.ticket_no`,
      [req.params.id]
    );

    const effortResult = await db.query(
      `SELECT u.username AS "Developer", rde.available_days AS "AvailableDays"
       FROM release_developer_effort rde
       JOIN users u ON rde.developer_id = u.id
       WHERE rde.release_id = $1
       ORDER BY u.username`,
      [req.params.id]
    );

    res.json({ success: true, release: releaseResult.rows[0], tickets: ticketsResult.rows, effort: effortResult.rows });
  } catch (error) {
    console.error(`Get release ${req.params.id} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to load release' });
  }
});

// POST /api/releases
router.post('/', auth, requireAdminOrDeliveryManager, async (req, res) => {
  const { name, description, releaseType } = req.body;
  if (!name || !String(name).trim()) {
    return res.status(400).json({ success: false, error: 'Version No is required.' });
  }
  if (!req.body.plannedDevFreezeDate) {
    return res.status(400).json({ success: false, error: 'Development Freeze Date is required.' });
  }
  if (releaseType && !['Main', 'Patch'].includes(releaseType)) {
    return res.status(400).json({ success: false, error: 'releaseType must be Main or Patch.' });
  }
  const orderError = validateDateOrder(req.body);
  if (orderError) return res.status(400).json({ success: false, error: orderError });

  try {
    const { rows } = await db.query(
      `INSERT INTO releases (
         name, description, status, release_type,
         planned_dev_freeze_date, planned_merge_review_start_date,
         planned_test_release_date, planned_final_release_date
       ) VALUES ($1, $2, 'Planning', $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        String(name).trim(), description || null, releaseType || 'Main',
        req.body.plannedDevFreezeDate, req.body.plannedMergeReviewStartDate || null,
        req.body.plannedTestReleaseDate || null, req.body.plannedFinalReleaseDate || null,
      ]
    );
    res.status(201).json({ success: true, release: rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ success: false, error: 'A release with this Version No already exists.' });
    }
    console.error('Create release error:', error);
    res.status(500).json({ success: false, error: 'Failed to create release' });
  }
});

// PUT /api/releases/:id
router.put('/:id', auth, requireAdminOrDeliveryManager, async (req, res) => {
  if (req.body.plannedDevFreezeDate === null || req.body.plannedDevFreezeDate === '') {
    return res.status(400).json({ success: false, error: 'Development Freeze Date cannot be cleared.' });
  }
  if (req.body.releaseType && !['Main', 'Patch'].includes(req.body.releaseType)) {
    return res.status(400).json({ success: false, error: 'releaseType must be Main or Patch.' });
  }
  const orderError = validateDateOrder(req.body);
  if (orderError) return res.status(400).json({ success: false, error: orderError });

  try {
    const existing = await db.query('SELECT status FROM releases WHERE id = $1', [req.params.id]);
    if (existing.rows.length === 0) return res.status(404).json({ success: false, error: 'Release not found' });
    if (['Released', 'Closed'].includes(existing.rows[0].status)) {
      return res.status(400).json({ success: false, error: 'This release is Released/Closed and can no longer be edited.' });
    }

    const { name, description, releaseType } = req.body;
    const { rows } = await db.query(
      `UPDATE releases SET
         name = COALESCE($1, name),
         description = COALESCE($2, description),
         release_type = COALESCE($3, release_type),
         planned_dev_freeze_date = COALESCE($4, planned_dev_freeze_date),
         planned_merge_review_start_date = COALESCE($5, planned_merge_review_start_date),
         planned_test_release_date = COALESCE($6, planned_test_release_date),
         planned_final_release_date = COALESCE($7, planned_final_release_date),
         updated_at = NOW()
       WHERE id = $8 RETURNING *`,
      [
        name ? String(name).trim() : null, description, releaseType || null,
        req.body.plannedDevFreezeDate || null, req.body.plannedMergeReviewStartDate || null,
        req.body.plannedTestReleaseDate || null, req.body.plannedFinalReleaseDate || null, req.params.id,
      ]
    );
    res.json({ success: true, release: rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ success: false, error: 'A release with this Version No already exists.' });
    }
    console.error(`Update release ${req.params.id} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update release' });
  }
});

// QA is now continuous per-ticket (Under Testing / Testing Completed), so the
// release itself no longer has a separate "Test Release" phase.
const FORWARD_TRANSITIONS = {
  Planning: ['Active'],
  Active: ['Released'],
  Released: ['Closed'],
  Closed: ['Planning', 'Active'],
};

// PUT /api/releases/:id/status
router.put('/:id/status', auth, requireAdminOrDeliveryManager, async (req, res) => {
  const { status: newStatus, force } = req.body;
  try {
    const existing = await db.query('SELECT * FROM releases WHERE id = $1', [req.params.id]);
    if (existing.rows.length === 0) return res.status(404).json({ success: false, error: 'Release not found' });
    const release = existing.rows[0];

    const allowed = FORWARD_TRANSITIONS[release.status] || [];
    if (!allowed.includes(newStatus)) {
      return res.status(400).json({ success: false, error: `Cannot move a release from "${release.status}" to "${newStatus}".` });
    }

    // Reopening a Closed release is an Admin-only override.
    if (release.status === 'Closed' && req.user.userType !== 'Admin') {
      return res.status(403).json({ success: false, error: 'Only an Admin can reopen a Closed release.' });
    }

    if (newStatus === 'Released') {
      const openResult = await db.query(
        `SELECT id, status FROM tickets WHERE release_id = $1 AND status NOT IN ('Testing Completed', 'Released')`,
        [req.params.id]
      );
      const openTickets = openResult.rows;
      if (openTickets.length > 0 && !force) {
        return res.status(400).json({
          success: false,
          error: `Cannot finalize - ${openTickets.length} ticket(s) in this release haven't reached Testing Completed yet.`,
          openCount: openTickets.length,
        });
      }

      const actualReleaseDate = req.body.actualReleaseDate || new Date().toISOString().split('T')[0];
      if (new Date(actualReleaseDate) > new Date()) {
        return res.status(400).json({ success: false, error: 'Actual release date cannot be in the future.' });
      }

      if (openTickets.length > 0 && force) {
        for (const t of openTickets) {
          await db.query(
            `UPDATE tickets SET release_id = NULL, tester_id = NULL, testing_status = 'Not Started',
                                 status = 'Development Completed', updated_at = NOW()
             WHERE id = $1`,
            [t.id]
          );
          await db.query(
            `INSERT INTO ticket_activity_log (ticket_id, from_status, to_status, note, actor_id, actor_role)
             VALUES ($1, $2, 'Development Completed', $3, $4, $5)`,
            [t.id, t.status, `Excluded from release ${release.name} at force-finalize`, req.user.id, req.user.userType]
          );
        }
      }

      const { rows } = await db.query(
        `UPDATE releases SET status = $1, actual_release_date = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
        [newStatus, actualReleaseDate, req.params.id]
      );
      return res.json({ success: true, release: rows[0], excludedCount: openTickets.length });
    }

    const { rows } = await db.query(
      `UPDATE releases SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [newStatus, req.params.id]
    );
    res.json({ success: true, release: rows[0] });
  } catch (error) {
    console.error(`Update release status ${req.params.id} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update release status' });
  }
});

// PUT /api/releases/:id/effort - batch-set available effort days per developer.
router.put('/:id/effort', auth, requireAdminOrTeamLead, async (req, res) => {
  const { entries } = req.body;
  if (!Array.isArray(entries)) {
    return res.status(400).json({ success: false, error: 'entries must be an array.' });
  }

  try {
    const releaseResult = await db.query('SELECT id FROM releases WHERE id = $1', [req.params.id]);
    if (releaseResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Release not found' });

    for (const entry of entries) {
      const devResult = await db.query('SELECT id FROM users WHERE username = $1', [entry.developer]);
      if (devResult.rows.length === 0) continue;
      await db.query(
        `INSERT INTO release_developer_effort (release_id, developer_id, available_days, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (release_id, developer_id) DO UPDATE SET available_days = $3, updated_at = NOW()`,
        [req.params.id, devResult.rows[0].id, Number(entry.availableDays) || 0]
      );
    }
    res.json({ success: true });
  } catch (error) {
    console.error(`Update release effort ${req.params.id} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to update effort days' });
  }
});

// DELETE /api/releases/:id
router.delete('/:id', auth, requireAdmin, async (req, res) => {
  try {
    const countResult = await db.query('SELECT COUNT(*) FROM tickets WHERE release_id = $1', [req.params.id]);
    if (parseInt(countResult.rows[0].count, 10) > 0) {
      return res.status(400).json({ success: false, error: 'Cannot delete a release that still has tickets linked to it.' });
    }
    const { rows } = await db.query('DELETE FROM releases WHERE id = $1 RETURNING id', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, error: 'Release not found' });
    res.json({ success: true });
  } catch (error) {
    console.error(`Delete release ${req.params.id} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to delete release' });
  }
});

module.exports = router;
