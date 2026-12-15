const express = require('express');
const cors = require('cors');
require('dotenv').config();
const path = require('path');

const app = express();
const allowedOrigin = process.env.FRONTEND_ORIGIN;
app.use(cors({
  origin: allowedOrigin ? allowedOrigin.split(',').map(origin => origin.trim()) : true,
  credentials: true,
}));
app.use(express.json()); // Parse JSON bodies

// Serve uploaded files statically
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// --- Import Routes ---
const authRoutes = require('./routes/auth');
const ticketRoutes = require('./routes/tickets');
const masterDataRoutes = require('./routes/masterData');
const mastersRoutes = require('./routes/masters');
const developerLogRoutes = require('./routes/developerLogs');
const commentRoutes = require('./routes/comments');
const fileRoutes = require('./routes/files');
const notificationRoutes = require('./routes/notifications');
const settingsRoutes = require('./routes/settings');
const releaseRoutes = require('./routes/releases');

// --- Use Routes ---
app.use('/api/auth', authRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/master-data', masterDataRoutes);
app.use('/api/masters', mastersRoutes);
app.use('/api/dev-logs', developerLogRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/releases', releaseRoutes);

// A simple test route
app.get('/api/test', (req, res) => {
  res.json({ success: true, message: 'API is working' });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
