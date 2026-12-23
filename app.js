const express = require('express');
const cors = require('cors');
const userRoutes = require('./routes/userRoutes');
const listRoutes = require('./routes/listRoutes');

const allowedOrigins = [
  'http://localhost:5173',                // for local dev
  'https://gastos-front-three.vercel.app', // your deployed frontend
];

/**
 * Builds the Express app without connecting to the database or listening,
 * so tests can use it. `isDbConnected` reports the database state for /status.
 */
function createApp({ isDbConnected = () => false } = {}) {
  const app = express();
  app.use(express.json());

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

  app.use('/api/users', userRoutes);
  app.use('/api/list', listRoutes);

  app.get('/status', (req, res) => {
    const connected = isDbConnected();
    res.json({
      status: connected ? 'ok' : 'error',
      mongoConnected: connected,
      message: connected ? 'MongoDB connection successful' : 'MongoDB not connected',
    });
  });

  return app;
}

module.exports = { createApp };
