// The rules for reviewing captured payments: listing, accepting and ignoring them.
// Only the owner of a capture can see or change it.
const mongoose = require('mongoose');
const Capture = require('../models/capture');
const Expense = require('../models/expense');
const List = require('../models/list');
const { findDuplicates } = require('./captureDuplicates');
const { createExpense, readDescription, readExpenseValues, removeExpense } = require('./expenses');

const models = { Capture, Expense, List };

// A request that stops half way must not keep its capture locked.
const CLAIM_LIFETIME = 5 * 60 * 1000;
const DUPLICATE_KEY = 11000;

const notFound = { status: 404, message: 'Capture not found' };
const handled = { status: 409, message: 'Capture already handled' };

/** Matches a pending capture that no request is working on. */
const awaitingReview = (userId, now) => ({
  userId,
  status: 'pending',
  $or: [{ claimedAt: null }, { claimedAt: { $lte: new Date(now - CLAIM_LIFETIME) } }],
});

const toInboxItem = (capture) => ({
  _id: capture._id,
  amount: capture.amount ?? null,
  merchant: capture.merchant ?? null,
  text: capture.text ?? null,
  source: capture.source ?? null,
  occurredAt: capture.occurredAt ?? null,
  occurredOn: capture.occurredOn ?? null,
  receivedAt: capture.receivedAt,
  duplicateCount: capture.duplicateCount ?? 0,
});

/** The captures waiting for the user, newest first, with likely duplicates flagged. */
async function listPendingCaptures(userId, deps = models) {
  const captures = await deps.Capture.find(awaitingReview(userId, Date.now())).sort({ receivedAt: -1 });
  const isDuplicate = await findDuplicates(userId, captures, deps);
  return captures.map((capture) => ({ ...toInboxItem(capture), possibleDuplicate: isDuplicate(capture) }));
}

/** Records the outcome. The raw text is not kept once a capture is handled. */
const markHandled = (filter, status, { Capture }) =>
  Capture.updateOne(filter, {
    $set: { status, handledAt: new Date() },
    $unset: { text: 1, claimedAt: 1 },
  });

/** An expense under the reserved ID means the capture was accepted: finish the job. */
async function finishAccept(capture, expense, deps) {
  await deps.List.updateOne({ _id: expense.listId }, { $addToSet: { expenses: expense._id } });
  await markHandled({ _id: capture._id }, 'accepted', deps);
  return handled;
}

/** A failure here is only logged: the claim expires by itself. */
async function releaseClaim(claim, { Capture }) {
  try {
    await Capture.updateOne(claim, { $unset: { claimedAt: 1 } });
  } catch (error) {
    console.error('Capture claim not released:', error.name);
  }
}

/** The ID the expense of this capture will have, chosen once so a retry reuses it. */
async function reserveExpenseId(capture, claim, { Capture }) {
  if (capture.expenseId) return capture.expenseId;

  const expenseId = new mongoose.Types.ObjectId();
  const { matchedCount } = await Capture.updateOne(claim, { $set: { expenseId } });
  return matchedCount ? expenseId : null;
}

/**
 * Takes a pending capture for one request at a time and runs `act(capture, claim)`
 * on it, unless its expense turns out to exist already. `claim` matches the
 * capture only while this request holds it.
 */
async function withClaimedCapture(userId, captureId, deps, act) {
  if (!mongoose.isValidObjectId(captureId)) return notFound;

  const claimedAt = new Date();
  const capture = await deps.Capture.findOneAndUpdate(
    { _id: captureId, ...awaitingReview(userId, claimedAt.getTime()) },
    { $set: { claimedAt } },
    { new: true }
  );
  if (!capture) {
    return (await deps.Capture.exists({ _id: captureId, userId })) ? handled : notFound;
  }

  const claim = { _id: capture._id, claimedAt };
  try {
    const expense = capture.expenseId && (await deps.Expense.findById(capture.expenseId));
    return expense ? await finishAccept(capture, expense, deps) : await act(capture, claim);
  } finally {
    await releaseClaim(claim, deps);
  }
}

/**
 * Creates the expense under the reserved ID. A failure removes what was written,
 * but only for the request that reserved the ID, while its claim lasts.
 */
async function createReservedExpense(list, values, userId, { expenseId, reservedHere, claimedAt }, deps) {
  try {
    return await createExpense(list, values, userId, { expenseId, Expense: deps.Expense });
  } catch (error) {
    // An ID reserved earlier may belong to an expense that request is still storing.
    // So may one behind a duplicate key, or after the claim could be taken over.
    const ours = reservedHere
      && error.code !== DUPLICATE_KEY
      && Date.now() - claimedAt.getTime() < CLAIM_LIFETIME;
    if (ours) await removeExpense(list._id, expenseId, deps);
    throw error;
  }
}

/** The values for the expense, or why the request is refused. */
function readAcceptance({ amount, date, description, category }) {
  const read = readExpenseValues({ amount, date });
  if (read.status) return read;
  if (!read.date) return { status: 400, message: 'A valid date (YYYY-MM-DD) is required' };

  const text = readDescription(description);
  if (!text) return { status: 400, message: 'A description is required' };

  return { values: { amount, date, description: text, category } };
}

/**
 * Turns a capture into an expense of a list the user has already been allowed to use.
 * Returns `{ expense }`, or `{ status, message }`.
 */
async function acceptCapture(userId, captureId, list, body, deps = models) {
  const { values, ...refusal } = readAcceptance(body);
  if (!values) return refusal;

  return withClaimedCapture(userId, captureId, deps, async (capture, claim) => {
    const expenseId = await reserveExpenseId(capture, claim, deps);
    if (!expenseId) return handled;

    const reservation = { expenseId, reservedHere: !capture.expenseId, claimedAt: claim.claimedAt };
    const result = await createReservedExpense(list, values, userId, reservation, deps);
    // Not limited to the claim: the expense exists, so the capture is accepted.
    if (result.expense) await markHandled({ _id: capture._id }, 'accepted', deps);
    return result;
  });
}

/** Drops a capture without creating or removing any expense. */
async function ignoreCapture(userId, captureId, deps = models) {
  return withClaimedCapture(userId, captureId, deps, async (capture, claim) => {
    const { matchedCount } = await markHandled(claim, 'ignored', deps);
    return matchedCount ? {} : handled;
  });
}

module.exports = { listPendingCaptures, acceptCapture, ignoreCapture };
