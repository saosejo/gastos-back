// The rules for capture keys: the credential a phone uses to send payments.
const crypto = require('crypto');
const CaptureKey = require('../models/captureKey');

const KEY_PREFIX = 'gck_';
const KEY_BYTES = 32;

/** What is stored, and looked up, in place of the key. */
const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');

/**
 * Gives the user a new key, replacing any previous one, and returns it.
 * This is the only time the key is available.
 */
async function createKey(userId, { model = CaptureKey } = {}) {
  const key = KEY_PREFIX + crypto.randomBytes(KEY_BYTES).toString('base64url');
  const createdAt = new Date();

  // One atomic write, so simultaneous requests leave a single valid key.
  await model.findOneAndUpdate(
    { userId },
    { $set: { keyHash: hashKey(key), createdAt }, $unset: { lastUsedAt: 1 } },
    { upsert: true }
  );

  return { key, createdAt };
}

/** Whether the user has a key, and its dates. Never the key or its hash. */
async function getKeyStatus(userId, { model = CaptureKey } = {}) {
  const found = await model.findOne({ userId });
  if (!found) return { exists: false };

  const { createdAt, lastUsedAt } = found;
  return { exists: true, createdAt, ...(lastUsedAt && { lastUsedAt }) };
}

/** The ID of the user whose key this is, or null. Records that the key was used. */
async function findKeyOwner(key, { model = CaptureKey } = {}) {
  const found = await model.findOneAndUpdate(
    { keyHash: hashKey(key) },
    { $set: { lastUsedAt: new Date() } }
  );
  return found ? found.userId : null;
}

/** Makes the user's key unusable. Does nothing if there is none. */
async function revokeKey(userId, { model = CaptureKey } = {}) {
  await model.deleteOne({ userId });
}

module.exports = { createKey, getKeyStatus, findKeyOwner, revokeKey };
