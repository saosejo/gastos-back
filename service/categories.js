// Business rules for the categories of a list.
const moment = require('moment');
const List = require('../models/list');
const Expense = require('../models/expense');
const Category = require('../models/category');

const FALLBACK_NAME = 'Others';
const models = { List, Expense, Category };

const isFallback = (category) => category.name === FALLBACK_NAME;

/** A removed category still takes expenses dated before the month it was removed in. */
const findCategoryFor = (categories, name, date) =>
  categories.find(
    (category) => category.name === name && (!category.removedFrom || date < category.removedFrom)
  );

/**
 * The first day of the month a removal applies to, as a UTC date.
 * The client says which month it is in; only one that can be current somewhere is accepted.
 */
function removalMonth(requested, now = new Date()) {
  const current = [0, -1, 1].map((days) => moment.utc(now).add(days, 'day').startOf('month'));
  const match = current.find((month) => month.format('YYYY-MM-DD') === requested);
  return (match ?? current[0]).toDate();
}

/** Deletes the category documents that no other list points to. */
async function deleteUnusedCategories(listId, categoryIds, { List, Category } = models) {
  for (const categoryId of categoryIds) {
    const isUsedElsewhere = await List.exists({ _id: { $ne: listId }, categories: categoryId });
    if (!isUsedElsewhere) {
      await Category.findByIdAndDelete(categoryId);
    }
  }
}

const restore = (categoryId, changes, { Category }) =>
  Category.findByIdAndUpdate(categoryId, { ...changes, $unset: { removedFrom: 1 } }, { new: true });

async function createInList(list, values, { Category }) {
  const category = await new Category(values).save();
  list.categories.push(category._id);
  await list.save();
  return category;
}

/** Adds a category. Adding the name of a removed one brings that one back. */
async function addCategory(list, { name, budget }, deps = models) {
  await list.populate('categories');
  const values = { name, budget: budget || 0 };
  const existing = list.categories.find((category) => category.name === name);

  if (!existing) {
    return { category: await createInList(list, values, deps) };
  }
  if (!existing.removedFrom) {
    return { status: 400, message: 'Category with this name already exists in the list' };
  }
  return { category: await restore(existing._id, values, deps) };
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Renames or re-budgets a category. Names stay unique, counting removed categories too. */
async function updateCategory(list, categoryId, { name, budget }, { Category } = models) {
  await list.populate('categories');
  if (!list.categories.some((category) => String(category._id) === categoryId)) {
    return { status: 404, message: 'Category not found' };
  }

  const isTaken = list.categories.some(
    (category) => String(category._id) !== categoryId && sameName(category.name, name)
  );
  if (isTaken) {
    return { status: 400, message: 'Category with this name already exists in the list' };
  }

  const changes = { name: name.trim(), budget };
  return { category: await Category.findByIdAndUpdate(categoryId, changes, { new: true }) };
}

/** Returns the list's `Others` category, creating or restoring it when needed. */
async function fallbackCategory(list, deps) {
  const existing = list.categories.find(isFallback);
  if (!existing) {
    return createInList(list, { name: FALLBACK_NAME, budget: 0 }, deps);
  }
  return existing.removedFrom ? restore(existing._id, {}, deps) : existing;
}

/**
 * Removes a category from the month starting at `from` onwards.
 * Expenses from that month on move to `Others`. Earlier expenses keep the category,
 * which then stays on the list, marked as removed, so those periods still show it.
 */
async function removeCategory(list, categoryId, from, deps = models) {
  const { Expense, Category } = deps;
  await list.populate('categories');
  const category = list.categories.find((c) => String(c._id) === categoryId);
  if (!category) {
    return { status: 404, message: 'Category not found' };
  }

  const current = { listId: list._id, category: category._id, date: { $gte: from } };
  if (await Expense.exists(current)) {
    if (isFallback(category)) {
      return { status: 400, message: `${FALLBACK_NAME} has expenses this month and cannot be deleted` };
    }
    const fallback = await fallbackCategory(list, deps);
    await Expense.updateMany(current, { category: fallback._id });
  }

  const hasHistory = await Expense.exists({ listId: list._id, category: category._id, date: { $lt: from } });
  if (hasHistory) {
    await Category.findByIdAndUpdate(category._id, { removedFrom: from });
  } else {
    list.categories.pull(category._id);
    await list.save();
    await deleteUnusedCategories(list._id, [category._id], deps);
  }

  return { keptForHistory: Boolean(hasHistory) };
}

module.exports = {
  findCategoryFor,
  removalMonth,
  addCategory,
  updateCategory,
  removeCategory,
  deleteUnusedCategories,
};
