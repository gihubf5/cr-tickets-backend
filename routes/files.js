const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const multer = require('multer');
const fs = require('fs');
const path = require('path');

// Ensure the uploads directory exists
const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}

// Multer configuration for file storage
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    // Create a unique filename to avoid conflicts
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ storage: storage });

// GET /api/files/:ticketNo
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT 
         f.id AS "FileID", t.ticket_no AS "TicketNo", f.file_name AS "FileName", f.mime_type AS "MimeType",
         f.file_url AS "FileUrl", f.description AS "Description", u.username AS "UploadedBy",
         f.file_size AS "FileSize", f.created_at AS "CreatedAt"
       FROM ticket_files f
       JOIN tickets t ON f.ticket_id = t.id
       JOIN users u ON f.uploader_id = u.id
       ORDER BY f.created_at DESC`
    );
    res.json({ success: true, files: rows });
  } catch (error) {
    console.error('Get files error:', error);
    res.status(500).json({ success: false, error: 'Failed to load files' });
  }
});

// GET /api/files/:ticketNo
router.get('/:ticketNo', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT 
         f.id AS "FileID", t.ticket_no AS "TicketNo", f.file_name AS "FileName", f.mime_type AS "MimeType",
         f.file_url AS "FileUrl", f.description AS "Description", u.username AS "UploadedBy",
         f.file_size AS "FileSize", f.created_at AS "CreatedAt"
       FROM ticket_files f
       JOIN tickets t ON f.ticket_id = t.id
       JOIN users u ON f.uploader_id = u.id
       WHERE t.ticket_no = $1
       ORDER BY f.created_at DESC`,
      [req.params.ticketNo]
    );
    res.json({ success: true, files: rows });
  } catch (error) {
    console.error(`Get files for ${req.params.ticketNo} error:`, error);
    res.status(500).json({ success: false, error: 'Failed to load files' });
  }
});

// POST /api/files/upload
// Note: The frontend must send 'multipart/form-data'
router.post('/upload', auth, upload.single('file'), async (req, res) => {
  const { ticketNo, description } = req.body;
  const uploaderId = req.user.id;
  const file = req.file;

  if (!file) return res.status(400).json({ success: false, error: 'No file uploaded.' });

  try {
    const ticketResult = await db.query('SELECT id FROM tickets WHERE ticket_no = $1', [ticketNo]);
    if (ticketResult.rows.length === 0) return res.status(404).json({ success: false, error: 'Ticket not found' });
    const ticketId = ticketResult.rows[0].id;

    // The URL will point to our static server path
    const fileUrl = `/uploads/${file.filename}`;

    const { rows } = await db.query(
      `INSERT INTO ticket_files (ticket_id, uploader_id, file_name, mime_type, file_url, description, file_size, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW()) RETURNING id`,
      [ticketId, uploaderId, file.originalname, file.mimetype, fileUrl, description, file.size]
    );
    res.status(201).json({ success: true, fileId: rows[0].id, fileUrl });
  } catch (error) {
    console.error('File upload error:', error);
    res.status(500).json({ success: false, error: 'Failed to process file upload' });
  }
});

module.exports = router;
