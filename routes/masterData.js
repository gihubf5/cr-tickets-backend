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
      crTypesRes,
      versionsRes,
      userTypesRes,
      developersRes,
      ticketTypesRes,
      releasesRes,
      supportStaffRes,
    ] = await Promise.all([
      db.query("SELECT name FROM clients WHERE is_active = true ORDER BY name"),
      db.query("SELECT name FROM cr_types WHERE is_active = true ORDER BY name"),
      db.query("SELECT name FROM releases WHERE archived_at IS NULL ORDER BY name"),
      db.query("SELECT name FROM user_types WHERE is_active = true ORDER BY name"),
      // Team Lead and Delivery Manager also take on development work themselves
      // (estimate/schedule/log/complete their own tickets), so they're part of
      // the assignable "developer" roster too, alongside actual Developers.
      db.query("SELECT username FROM users WHERE user_type IN ('Developer', 'Team Lead', 'Delivery Manager') ORDER BY username"),
      db.query("SELECT code, name FROM ticket_types WHERE is_active = true ORDER BY name"),
      db.query(`SELECT id, name, status, release_type, planned_dev_freeze_date,
                       planned_merge_review_start_date, planned_test_release_date, planned_final_release_date,
                       actual_test_release_date, actual_release_date
                FROM releases WHERE archived_at IS NULL ORDER BY planned_final_release_date NULLS LAST, name`),
      db.query("SELECT username FROM users WHERE user_type = 'Support Staff' ORDER BY username"),
    ]);

    const flatten = (rows) => rows.map(row => Object.values(row)[0]);

    const masterData = {
      clients: flatten(clientsRes.rows),
      crTypes: flatten(crTypesRes.rows),
      versions: flatten(versionsRes.rows),
      userTypes: flatten(userTypesRes.rows),
      developers: flatten(developersRes.rows),
      ticketTypes: ticketTypesRes.rows.map(r => ({ code: r.code, name: r.name })),
      releases: releasesRes.rows.map(r => ({
        id: r.id,
        name: r.name,
        status: r.status,
        releaseType: r.release_type,
        plannedDevFreezeDate: r.planned_dev_freeze_date,
        plannedMergeReviewStartDate: r.planned_merge_review_start_date,
        plannedTestReleaseDate: r.planned_test_release_date,
        plannedFinalReleaseDate: r.planned_final_release_date,
        actualTestReleaseDate: r.actual_test_release_date,
        actualReleaseDate: r.actual_release_date,
      })),
      supportStaff: flatten(supportStaffRes.rows),
    };

    res.json({ success: true, data: masterData });
  } catch (error) {
    console.error('Get master data error:', error);
    res.status(500).json({ success: false, error: 'Failed to load master data' });
  }
});

module.exports = router;
