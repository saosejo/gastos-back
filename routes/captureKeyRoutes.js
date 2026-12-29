const express = require('express');
const { authMiddleware } = require('../service/authMiddleware');
const { createKey, getKeyStatus, revokeKey } = require('../service/captureKeys');
const { safeHandler } = require('../service/safeHandler');

const router = express.Router();
const handle = safeHandler('Capture key');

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
