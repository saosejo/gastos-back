const express = require('express');
const { authMiddleware } = require('../service/authMiddleware');
const { createKey, getKeyStatus, revokeKey } = require('../service/captureKeys');

const router = express.Router();

/** Answers 500 when the handler fails. */
const handle = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    // Only the name: a database error can quote the query, which holds the key hash.
    console.error('Capture key request failed:', error.name);
    res.status(500).json({ message: 'Server error' });
  }
};

// The user always comes from the login token, never from the request.
router.post('/', authMiddleware, handle(async (req, res) => {
  res.status(201).json(await createKey(req.user));
}));

router.get('/', authMiddleware, handle(async (req, res) => {
  res.json(await getKeyStatus(req.user));
}));

router.delete('/', authMiddleware, handle(async (req, res) => {
  await revokeKey(req.user);
  res.json({ message: 'Capture key revoked' });
}));

module.exports = router;
