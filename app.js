const express = require('express');
const cors = require('cors');
const userRoutes = require('./routes/userRoutes');
const listRoutes = require('./routes/listRoutes');
const captureKeyRoutes = require('./routes/captureKeyRoutes');
const captureRoutes = require('./routes/captureRoutes');
const { bodyErrorHandler } = require('./service/bodyErrorHandler');

const defaultOrigins = [
  'http://localhost:5173',                // for local dev
  'https://gastos-front-three.vercel.app', // your deployed frontend
];

// Extra origins for other deployments (such as QA), comma separated.
const parseOrigins = (value = '') =>
  value.split(',').map((origin) => origin.trim().replace(/\/+$/, '')).filter(Boolean);

/**
 * Builds the Express app without connecting to the database or listening,
 * so tests can use it. `isDbConnected` reports the database state for /status.
 */
function createApp({
  isDbConnected = () => false,
  extraOrigins = parseOrigins(process.env.ALLOWED_ORIGINS),
} = {}) {
  const allowedOrigins = [...defaultOrigins, ...extraOrigins];
  const app = express();
  app.use(cors({
    origin: function (origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization']
  }));

  // Before the body parser: the capture key is checked before the body is read.
  app.use('/api/captures', captureRoutes);
  app.use(express.json());

  app.use('/api/users', userRoutes);
  app.use('/api/list', listRoutes);
  app.use('/api/capture-key', captureKeyRoutes);

  app.get('/status', (req, res) => {
    const connected = isDbConnected();
    res.json({
      status: connected ? 'ok' : 'error',
      mongoConnected: connected,
      message: connected ? 'MongoDB connection successful' : 'MongoDB not connected',
    });
  });

  app.use(bodyErrorHandler);

  return app;
}

module.exports = { createApp };
