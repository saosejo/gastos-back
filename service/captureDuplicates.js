// Says which captures look like a payment already recorded. It only flags them.
const Capture = require('../models/capture');
const Expense = require('../models/expense');
const List = require('../models/list');
const { isListMember } = require('./listAccess');

const models = { Capture, Expense, List };

const DAY = 24 * 60 * 60 * 1000;

/** The calendar day of the payment, as a count of days. */
const paymentDay = ({ occurredOn, occurredAt, receivedAt }) =>
  Math.floor(new Date(occurredOn ?? occurredAt ?? receivedAt).getTime() / DAY);

const expenseDay = ({ date }) => Math.floor(new Date(date).getTime() / DAY);

const daysAreClose = (a, b) => Math.abs(a - b) <= 1;

const merchantName = (merchant) => (merchant ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** A missing merchant cannot tell two payments apart. */
const merchantsAgree = (a, b) => {
  const [first, second] = [merchantName(a), merchantName(b)];
  return !first || !second || first === second;
};

const repeatsCapture = (capture, other) =>
  String(other._id) !== String(capture._id)
  && other.amount === capture.amount
  && daysAreClose(paymentDay(other), paymentDay(capture))
  && merchantsAgree(other.merchant, capture.merchant);

const repeatsExpense = (capture, expense) =>
  expense.amount === capture.amount && daysAreClose(expenseDay(expense), paymentDay(capture));

/** The expenses with these amounts that the user created in lists they can still use. */
async function findOwnExpenses(userId, amounts, { Expense, List }) {
  const expenses = await Expense.find({ createdBy: userId, amount: { $in: amounts } });
  if (!expenses.length) return [];

  const lists = await List.find({ _id: { $in: expenses.map((expense) => expense.listId) } });
  const usable = new Set(lists.filter((list) => isListMember(list, userId)).map((list) => String(list._id)));
  return expenses.filter((expense) => usable.has(String(expense.listId)));
}

/**
 * Returns a function telling whether one of the user's captures is likely a
 * duplicate of another capture or of an expense. Without an amount, never.
 */
async function findDuplicates(userId, captures, deps = models) {
  const amounts = captures.map((capture) => capture.amount).filter((amount) => amount != null);
  if (!amounts.length) return () => false;

  const [others, expenses] = await Promise.all([
    deps.Capture.find({ userId, status: { $in: ['pending', 'accepted'] }, amount: { $in: amounts } }),
    findOwnExpenses(userId, amounts, deps),
  ]);

  return (capture) => capture.amount != null && (
    others.some((other) => repeatsCapture(capture, other))
    || expenses.some((expense) => repeatsExpense(capture, expense))
  );
}

module.exports = { findDuplicates };
