const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const nodemailer = require('nodemailer');

// Nodemailer transporter setup
// IMPORTANT: Add these to your .env file
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: process.env.SMTP_PORT == 465, // true for 465, false for other ports
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// POST /api/notifications/email
router.post('/email', auth, async (req, res) => {
  const { type, ...data } = req.body;

  try {
    // This is a simplified version of the complex logic in code.gs
    // It can be expanded to perfectly match the original.
    let subject = '';
    let html = '';
    let to = [];

    // Get admin emails
    const adminRes = await db.query("SELECT email FROM users WHERE user_type = 'Admin' AND email IS NOT NULL");
    const adminEmails = adminRes.rows.map(r => r.email);

    switch (type) {
      case 'newTicket':
        subject = `[CR Ticket] New Ticket Created: ${data.ticketNo}`;
        html = `<p>A new ticket has been created by ${data.createdBy}.</p>
                <p><b>Ticket No:</b> ${data.ticketNo}</p>
                <p><b>Client:</b> ${data.client}</p>
                <p><b>Description:</b> ${data.description}</p>`;
        to = adminEmails;
        break;

      case 'ticketUpdated':
      case 'statusChange':
        subject = `[CR Ticket] Status Updated: ${data.ticketNo}`;
        html = `<p>The status for ticket ${data.ticketNo} has been updated from <b>${data.oldStatus}</b> to <b>${data.newStatus}</b>.</p>`;
        // Notify creator and admins
        const creatorRes = await db.query(
          `SELECT u.email FROM users u JOIN tickets t ON u.id = t.user_id WHERE t.ticket_no = $1`,
          [data.ticketNo]
        );
        to = [...adminEmails, ...creatorRes.rows.map(r => r.email)];
        break;

      case 'newComment':
        subject = `[CR Ticket] New Comment: ${data.ticketNo}`;
        html = `<p>${data.commenter || 'A user'} added a comment on ticket <b>${data.ticketNo}</b>.</p>
                <p>${data.comment || ''}</p>`;
        to = adminEmails;
        if (data.developer) {
          const developerRes = await db.query(
            `SELECT email FROM users WHERE username = $1 AND email IS NOT NULL`,
            [data.developer]
          );
          to = [...to, ...developerRes.rows.map(r => r.email)];
        }
        break;

      case 'leaveSubmitted': {
        const leaveRange = data.endDate && data.endDate !== data.startDate ? `${data.startDate} to ${data.endDate}` : data.startDate;
        subject = `[CR Ticket] Leave Submitted: ${data.developer}`;
        html = `<p>${data.developer} submitted leave for <b>${leaveRange}</b>.</p>
                <p>${data.notes || ''}</p>`;
        to = adminEmails;
        break;
      }

      case 'testingLoopNotice': {
        subject = `[CR Ticket] Needs rework: ${data.ticketNo}`;
        html = `<p>Ticket <b>${data.ticketNo}</b> came back from testing with overall result <b>${data.overallResult}</b> and needs rework.</p>
                <p>${data.remarks || ''}</p>`;
        const devRes = await db.query(`SELECT email FROM users WHERE username = $1 AND email IS NOT NULL`, [data.developer]);
        const broadcastRes = await db.query(
          `SELECT email FROM users WHERE user_type IN ('Team Lead', 'Manager', 'Delivery Manager') AND email IS NOT NULL`
        );
        to = [...devRes.rows.map(r => r.email), ...broadcastRes.rows.map(r => r.email)];
        break;
      }

      case 'leaveStatusChange': {
        const statusRange = data.leaveEndDate && data.leaveEndDate !== data.leaveDate ? `${data.leaveDate} to ${data.leaveEndDate}` : data.leaveDate;
        subject = `[CR Ticket] Leave ${data.newStatus}: ${data.developer}`;
        html = `<p>Leave for ${data.developer} on <b>${statusRange}</b> was marked <b>${data.newStatus}</b>.</p>`;
        const leaveUserRes = await db.query(
          `SELECT email FROM users WHERE username = $1 AND email IS NOT NULL`,
          [data.developer]
        );
        to = leaveUserRes.rows.map(r => r.email);
        break;
      }

      default:
        return res.json({ success: true, message: 'Notification type skipped.' });
    }

    if (to.length > 0) {
      // Remove duplicates and filter out null/empty emails
      const uniqueEmails = [...new Set(to)].filter(Boolean);

      if (uniqueEmails.length > 0) {
        await transporter.sendMail({
          from: `"CR Ticket System" <${process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER}>`,
          to: uniqueEmails.join(', '),
          subject: subject,
          html: html, // You can use a template engine for prettier emails
        });
      }
    }

    res.json({ success: true, message: 'Notification processed.' });

  } catch (error) {
    console.error('Send email error:', error);
    res.status(500).json({ success: false, error: 'Failed to send email notification' });
  }
});

// POST /api/notifications/subscribe
// Saves a web push subscription
router.post('/subscribe', auth, async (req, res) => {
  const { subscription } = req.body;
  const userId = req.user.id;

  if (!subscription) {
    return res.status(400).json({ success: false, error: 'Subscription object is required.' });
  }

  try {
    // Use ON CONFLICT to either insert a new subscription or update an existing one for the user.
    // This prevents duplicate subscriptions for the same user.
    await db.query(
      `INSERT INTO push_subscriptions (user_id, subscription_details)
       VALUES ($1, $2)
       ON CONFLICT (user_id) 
       DO UPDATE SET subscription_details = $2, created_at = NOW()`,
      [userId, subscription]
    );
    res.status(201).json({ success: true });
  } catch (error) {
    console.error('Save push subscription error:', error);
    res.status(500).json({ success: false, error: 'Failed to save push subscription' });
  }
});

module.exports = router;
