// Mounted before the app's body parser, so that a request is authenticated before
// its body is read. A route that takes a body parses it itself.
const express = require('express');
const { findKeyOwner } = require('../service/captureKeys');
const { parseCapture } = require('../service/captureInput');
const { receiveCapture } = require('../service/captures');
const { listPendingCaptures, acceptCapture, ignoreCapture } = require('../service/captureReview');
const { authMiddleware } = require('../service/authMiddleware');
const { requireListAccess } = require('../service/listAccess');
const { safeHandler } = require('../service/safeHandler');

const router = express.Router();
const handle = safeHandler('Capture');

const RESPONSES = {
  received: [201, { status: 'received' }],
  duplicate: [200, { status: 'duplicate' }],
  capped: [429, { message: 'Too many captures. Review or wait before sending more.' }],
};

// The phone authenticates with its capture key, never with a login token.
const captureKeyAuth = handle(async (req, res, next) => {
  const [, key] = /^Bearer (\S+)$/.exec(req.header('Authorization') ?? '') ?? [];
  const userId = key ? await findKeyOwner(key) : null;
  if (!userId) return res.status(401).json({ message: 'Invalid capture key' });

  req.user = String(userId);
  next();
});

router.post('/', captureKeyAuth, express.json(), handle(async (req, res) => {
  const { fields, error } = parseCapture(req.body);
  if (error) return res.status(400).json({ message: error });

  const [status, body] = RESPONSES[await receiveCapture(req.user, fields)];
  res.status(status).json(body);
}));

// Reviewing needs a login token: a capture key can only send.
router.get('/', authMiddleware, handle(async (req, res) => {
  res.json(await listPendingCaptures(req.user));
}));

const chosenList = requireListAccess({ listIdFrom: (req) => req.body.listId });

router.post('/:captureId/accept', authMiddleware, express.json(), chosenList, handle(async (req, res) => {
  const result = await acceptCapture(req.user, req.params.captureId, req.list, req.body);
  if (result.status) return res.status(result.status).json({ message: result.message });
  res.status(201).json(result.expense);
}));

router.post('/:captureId/ignore', authMiddleware, handle(async (req, res) => {
  const result = await ignoreCapture(req.user, req.params.captureId);
  if (result.status) return res.status(result.status).json({ message: result.message });
  res.json({ message: 'Capture ignored' });
}));

module.exports = router;
