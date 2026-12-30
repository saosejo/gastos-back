// The rules for storing captured payments. It never touches a list or an expense.
const Capture = require('../models/capture');

const MINUTE = 60 * 1000;
const RETRY_WINDOW = 10 * MINUTE;
const DAY = 24 * 60 * MINUTE;
const DAILY_CAP = 200;
const PENDING_CAP = 500;

/** Counts a retry on the capture it repeats. False if it repeats none. */
async function countRetry(userId, payloadHash, now, model) {
  if (!payloadHash) return false;

  const original = await model.findOneAndUpdate(
    { userId, payloadHash, receivedAt: { $gt: new Date(now.getTime() - RETRY_WINDOW) } },
    { $inc: { duplicateCount: 1 }, $set: { lastDuplicateAt: now } }
  );
  return Boolean(original);
}

async function isOverCap(userId, now, model) {
  const [today, pending] = await Promise.all([
    model.countDocuments({ userId, receivedAt: { $gt: new Date(now.getTime() - DAY) } }),
    model.countDocuments({ userId, status: 'pending' }),
  ]);
  return today >= DAILY_CAP || pending >= PENDING_CAP;
}

/**
 * Stores a parsed capture as pending for the user. Returns 'received',
 * 'duplicate' (a retry, not stored again) or 'capped' (not stored).
 */
async function receiveCapture(userId, fields, { model = Capture } = {}) {
  const receivedAt = new Date();

  // Retries come first: they take no room, so the caps do not apply to them.
  if (await countRetry(userId, fields.payloadHash, receivedAt, model)) return 'duplicate';
  if (await isOverCap(userId, receivedAt, model)) return 'capped';

  await model.create({ ...fields, userId, receivedAt });
  return 'received';
}

module.exports = { receiveCapture };
