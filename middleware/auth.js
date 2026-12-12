const jwt = require('jsonwebtoken');

/**
 * JWT Authentication Middleware
 * Verifies the token from the Authorization header.
 */
const auth = (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Authentication token required.' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded; // Attach user payload (id, username, userType) to the request
    next();
  } catch (error) {
    res.status(403).json({ success: false, error: 'Invalid or expired token.' });
  }
};

/**
 * Admin-only guard. Must run after `auth` so req.user is populated.
 */
const requireAdmin = (req, res, next) => {
  if (req.user?.userType !== 'Admin') {
    return res.status(403).json({ success: false, error: 'Access denied.' });
  }
  next();
};

module.exports = auth;
module.exports.requireAdmin = requireAdmin;