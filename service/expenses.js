// Business rules for the expenses of a list.
const moment = require('moment');
const List = require('../models/list');
const Expense = require('../models/expense');
const { findCategoryFor } = require('./categories');
const { isListMember } = require('./listAccess');

const models = { List, Expense };

const DAY_FORMAT = 'YYYY-MM-DD';
const PLAIN_DECIMAL = /^\d+(\.\d+)?$/;
const categoryNotFound = { status: 400, message: 'Category not found in the list' };

/** A number, or plain digits with an optional decimal part, above 0 and finite. Anything else is `null`. */
function readAmount(value) {
  const isNumberLike = typeof value === 'number' || (typeof value === 'string' && PLAIN_DECIMAL.test(value));
  if (!isNumberLike) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** A description with something in it, trimmed. Anything else is `null`. */
function readDescription(value) {
  return (typeof value === 'string' && value.trim()) || null;
}

/** A real calendar day written `YYYY-MM-DD`, as noon UTC of that day. Anything else is `null`. */
function readDay(value) {
  if (typeof value !== 'string') return null;
  const day = moment.utc(value, DAY_FORMAT, true);
  return day.isValid() ? day.hour(12).toDate() : null;
}

/**
 * Reads the amount and date a client sent for an expense.
 * Returns `{ amount, date }`, or `{ status, message }` for bad input.
 * An absent date gives no `date`; the caller decides what that means.
 */
function readExpenseValues({ amount, date }) {
  const readValue = readAmount(amount);
  if (readValue === null) {
    return { status: 400, message: 'A valid amount is required' };
  }

  if (date === undefined || date === null || date === '') {
    return { amount: readValue };
  }
  const day = readDay(date);
  if (!day) {
    return { status: 400, message: `A valid date (${DAY_FORMAT}) is required` };
  }
  return { amount: readValue, date: day };
}

/**
 * Adds an expense to a list the user has already been allowed to use.
 * Returns `{ expense }` with category and creator populated, or `{ status, message }` for bad input.
 * `expenseId` is an ID the caller has reserved; one in `values` is never used.
 */
async function createExpense(list, values, userId, { expenseId, Expense = models.Expense } = {}) {
  const read = readExpenseValues(values);
  if (read.status) return read;

  await list.populate('categories');

  const { amount, date = new Date() } = read;
  const category = findCategoryFor(list.categories, values.category?.name, date);
  if (!category) {
    return categoryNotFound;
  }

  const expense = new Expense({
    ...(expenseId && { _id: expenseId }),
    description: values.description,
    amount,
    date,
    listId: list._id,
    createdBy: userId,
    category: category._id,
  });
  await expense.save();

  // Not `push`: another request may have linked this expense meanwhile.
  list.expenses.addToSet(expense._id);
  await list.save();

  return { expense: await Expense.findById(expense._id).populate('category').populate('createdBy') };
}

/**
 * Replaces the description, amount, category and date of an expense in a list the user may use.
 * The caller makes sure all four are present.
 * Returns `{ expense }` with category and creator populated, or `{ status, message }`.
 */
async function updateExpense(expenseId, values, userId, { List, Expense } = models) {
  const expense = await Expense.findById(expenseId).populate('listId');
  if (!expense) {
    return { status: 404, message: 'Expense not found' };
  }
  if (!expense.listId || !isListMember(expense.listId, userId)) {
    return { status: 403, message: 'Access denied' };
  }

  const read = readExpenseValues(values);
  if (read.status) return read;

  const list = await List.findById(expense.listId._id).populate('categories');
  const category = findCategoryFor(list.categories, values.category.name, read.date);
  if (!category) {
    return categoryNotFound;
  }

  const changes = {
    description: readDescription(values.description),
    amount: read.amount,
    category: category._id,
    date: read.date,
  };
  const updated = await Expense.findByIdAndUpdate(expenseId, changes, { new: true })
    .populate('category')
    .populate('createdBy');
  return { expense: updated };
}

/** Deletes an expense and its reference on the list. */
async function removeExpense(listId, expenseId, { List, Expense } = models) {
  // The reference goes first, so a failure cannot leave the list naming a missing expense.
  await List.findByIdAndUpdate(listId, { $pull: { expenses: expenseId } });
  await Expense.findByIdAndDelete(expenseId);
}

module.exports = { readDescription, readExpenseValues, createExpense, updateExpense, removeExpense };
