const router = require('express').Router();
const db = require('../db');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

// Replicates the Apps Script SHA256 hashing
function hashPassword(password, salt) {
  const input = password + salt;
  return crypto.createHash('sha256').update(input).digest('hex');
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { user, password } = req.body;
  if (!user || !password) {
    return res.status(400).json({ success: false, error: 'Username and password are required.' });
  }

  try {
    const { rows } = await db.query('SELECT * FROM users WHERE username = $1', [user]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    const userData = rows[0];

    let passwordIsValid = false;
    // Check against new bcrypt hash first, then fall back to old SHA256
    if (userData.password_hash.startsWith('$2b$')) {
      passwordIsValid = await bcrypt.compare(password, userData.password_hash);
    } else {
      const inputHash = hashPassword(password, userData.password_salt);
      passwordIsValid = (inputHash === userData.password_hash);
    }

    if (passwordIsValid) {
      // Passwords match, create JWT
      const token = jwt.sign(
        // The payload that will be available in `req.user` after auth middleware
        { id: userData.id, username: userData.username, userType: userData.user_type, email: userData.email },
        process.env.JWT_SECRET, // Add a JWT_SECRET to your .env file!
        { expiresIn: '1d' }
      );

      res.json({
        success: true,
        token,
        user: {
          User: userData.username,
          UserType: userData.user_type,
          Email: userData.email,
          Phone: userData.phone,
        }
      });
    } else {
      res.status(401).json({ success: false, error: 'Invalid password' });
    }
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ success: false, error: 'Server error during login' });
  }
});

// POST /api/auth/signup
// Replicates the signup logic from code.gs
router.post('/signup', async (req, res) => {
  const { user, password, email, phone } = req.body;
  if (!user || !password) {
    return res.status(400).json({ success: false, error: 'Username and password are required.' });
  }

  try {
    const { rows } = await db.query('SELECT * FROM users WHERE username = $1', [user]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found in system. Please contact an admin.' });
    }

    const userData = rows[0];
    if (userData.password_hash) {
      return res.status(400).json({ success: false, error: 'User already registered. Please login.' });
    }

    // Use bcrypt for new signups
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    await db.query(
      `UPDATE users SET email = $1, phone = $2, password_hash = $3, password_salt = $4, updated_at = NOW()
       WHERE id = $5`,
      [email || null, phone || null, passwordHash, salt, userData.id]
    );

    res.json({ success: true, message: 'Signup successful. Please login.' });

  } catch (error) {
    console.error('Signup error:', error);
    res.status(500).json({ success: false, error: 'Server error during signup' });
  }
});

const auth = require('../middleware/auth');

// GET /api/auth/public-users
// Used by the login/signup screen before a JWT exists.
router.get('/public-users', async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT username AS "User", user_type AS "UserType", email AS "Email", phone AS "Phone",
             (password_hash IS NOT NULL) AS "hasPassword"
      FROM users ORDER BY username
    `);
    res.json({ success: true, users: rows });
  } catch (error) {
    console.error('Get public users error:', error);
    res.status(500).json({ success: false, error: 'Failed to load users' });
  }
});

// GET /api/auth/users
// Replicates getUsers()
router.get('/users', auth, async (req, res) => {
  // Optional: Restrict to Admins
  if (req.user.userType !== 'Admin') {
    return res.status(403).json({ success: false, error: 'Access denied.' });
  }
  try {
    const { rows } = await db.query(`
      SELECT username AS "User", user_type AS "UserType", email AS "Email", phone AS "Phone",
             (password_hash IS NOT NULL) AS "hasPassword"
      FROM users ORDER BY username
    `);
    res.json({ success: true, users: rows });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ success: false, error: 'Failed to load users' });
  }
});

// PUT /api/auth/profile
// Replicates updateUserProfile()
router.put('/profile', auth, async (req, res) => {
  const { email, phone, password } = req.body;
  const userId = req.user.id; // Get user ID from the authenticated token

  try {
    if (password) {
      // If password is being updated, use bcrypt
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password, salt);
      await db.query(
        `UPDATE users SET email = $1, phone = $2, password_hash = $3, password_salt = $4, updated_at = NOW()
         WHERE id = $5`,
        [email, phone, passwordHash, salt, userId]
      );
    } else {
      // Just updating profile info
      await db.query(
        'UPDATE users SET email = $1, phone = $2, updated_at = NOW() WHERE id = $3',
        [email, phone, userId]
      );
    }

    res.json({ success: true, message: 'Profile updated successfully.' });

  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ success: false, error: 'Server error updating profile' });
  }
});

// GET /api/auth/me
// A new helpful endpoint to get current user data from a token
router.get('/me', auth, async (req, res) => {
  try {
    const { rows } = await db.query('SELECT id, username, user_type, email, phone FROM users WHERE id = $1', [req.user.id]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    const userData = rows[0];
    res.json({
      success: true,
      user: {
        User: userData.username,
        UserType: userData.user_type,
        Email: userData.email,
        Phone: userData.phone,
      }
    });
  } catch (error) {
    console.error('Get /me error:', error);
    res.status(500).json({ success: false, error: 'Server error' });
  }
});


module.exports = router;
