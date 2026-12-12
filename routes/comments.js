const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');

// GET /api/comments
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT c.id AS "CommentID", t.ticket_no AS "TicketNo", u.username AS "User", c.comment AS "Comment", c.created_at AS "DateTime"
       FROM ticket_comments c
       JOIN tickets t ON c.ticket_id = t.id
       JOIN users u ON c.user_id = u.id
       ORDER BY c.created_at DESC`
    );
    res.json({ success: true, comments: rows });
  } catch (error) {
    console.error('Get comments error:', error);
    res.status(500).json({ success: false, error: 'Failed to load comments' });
  }
});

// GET /api/comments/:ticketNo
router.get('/:ticketNo', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT c.id AS "CommentID", t.ticket_no AS "TicketNo", u.username AS "User", c.comment AS "Comment", c.created_at AS "DateTime"
       FROM ticket_comments c
       JOIN tickets t ON c.ticket_id = t.id
       JOIN users u ON c.user_id = u.id
       WHERE t.ticket_no = $1
       ORDER BY c.created_at DESC`,
      [req.params.ticketNo]
    );
    res.json({ success: true, comments: rows });
  } catch (error) {
    console.error(`Get comments for ${req.params.ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to load comments' });
  }
});

// POST /api/comments
router.post('/', auth, async (req, res) => {
  const { ticketNo, comment } = req.body;
  const userId = req.user.id;

  if (!ticketNo || !comment) {
    return res.status(400).json({ success: false, error: 'Ticket number and comment are required.' });
  }

  try {
    const ticketResult = await db.query('SELECT id FROM tickets WHERE ticket_no = $1', [ticketNo]);
    if (ticketResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Ticket not found' });
    }
    const ticketId = ticketResult.rows[0].id;

    const { rows } = await db.query(
      'INSERT INTO ticket_comments (ticket_id, user_id, comment, created_at) VALUES ($1, $2, $3, NOW()) RETURNING id',
      [ticketId, userId, comment]
    );

    res.status(201).json({ success: true, commentId: rows[0].id });
  } catch (error) {
    console.error('Add comment error:', error);
    res.status(500).json({ success: false, error: 'Failed to add comment' });
  }
});

module.exports = router;
