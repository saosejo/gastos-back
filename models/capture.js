// models/capture.js
const mongoose = require('mongoose');

// A payment sent by a phone, kept until its owner reviews it. No unique index:
// no payment may be refused as a repeat of another.
const captureSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amount: Number,
  merchant: String,
  text: String,
  source: String,
  eventId: String,
  occurredAt: Date,
  // The local day of the payment, YYYY-MM-DD, when the phone told its offset.
  occurredOn: String,
  receivedAt: { type: Date, required: true },
  // Identifies the payload, so a retry can be recognised. Set only when it can.
  payloadHash: String,
  status: { type: String, enum: ['pending', 'accepted', 'ignored'], default: 'pending' },
  duplicateCount: { type: Number, default: 0 },
  lastDuplicateAt: Date,
  // Set while a request is accepting or ignoring the capture.
  claimedAt: Date,
  // Reserved by the first accept, so that a retry cannot make a second expense.
  expenseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense' },
  handledAt: Date
});

// For the daily cap and retry lookup, and for the pending cap.
captureSchema.index({ userId: 1, receivedAt: -1 });
captureSchema.index({ userId: 1, status: 1 });

module.exports = mongoose.model('Capture', captureSchema);
