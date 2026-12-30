// models/captureKey.js
const mongoose = require('mongoose');

// A collection of its own, not a field on User: users are populated into responses
// that other list members read.
const captureKeySchema = new mongoose.Schema({
  // Unique: a user has at most one active key.
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  // SHA-256 of the key. The key itself is never stored.
  // Indexed: every payment a phone sends is looked up by it.
  keyHash: { type: String, required: true, index: true },
  createdAt: { type: Date, required: true },
  lastUsedAt: Date
});

module.exports = mongoose.model('CaptureKey', captureKeySchema);
