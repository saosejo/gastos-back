// Business rules for the expenses of a list.
const Expense = require('../models/expense');
const { findCategoryFor } = require('./categories');

const models = { Expense };

/**
 * Adds an expense to a list the user has already been allowed to use.
 * Returns `{ expense }` with category and creator populated, or `{ status, message }` for bad input.
 */
async function createExpense(list, values, userId, { Expense } = models) {
  const amount = parseFloat(values.amount);
  if (!Number.isFinite(amount)) {
    return { status: 400, message: 'A valid amount is required' };
  }

  await list.populate('categories');

  const date = values.date ? new Date(values.date + 'T12:00:00.000Z') : new Date();
  const category = findCategoryFor(list.categories, values.category?.name, date);
  if (!category) {
    return { status: 400, message: 'Category not found in the list' };
  }

  const expense = new Expense({
    description: values.description,
    amount,
    date,
    listId: list._id,
    createdBy: userId,
    category: category._id,
  });
  await expense.save();

  list.expenses.push(expense._id);
  await list.save();

  return { expense: await Expense.findById(expense._id).populate('category').populate('createdBy') };
}

module.exports = { createExpense };
