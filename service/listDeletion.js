// Deleting a list and everything that only exists because of it.
const List = require('../models/list');
const Expense = require('../models/expense');
const User = require('../models/user');
const Recurrence = require('../models/recurrence');
const Category = require('../models/category');
const { deleteUnusedCategories } = require('./categories');

const models = { List, Expense, User, Recurrence, Category };

/** The list itself goes last, so a failed delete can simply be tried again. */
async function deleteList(list, deps = models) {
  const { List, Expense, User, Recurrence } = deps;

  await Expense.deleteMany({ listId: list._id });
  await deleteUnusedCategories(list._id, list.categories, deps);
  if (list.recurrence) {
    await Recurrence.findByIdAndDelete(list.recurrence);
  }
  await User.updateMany({ sharedLists: list._id }, { $pull: { sharedLists: list._id } });
  await List.findByIdAndDelete(list._id);
}

module.exports = { deleteList };
