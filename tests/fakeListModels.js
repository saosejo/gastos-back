// In-memory List and Expense models for the capture review tests. Lists behave as
// documents (populate, push, save) and expenses can be built with `new`, so a test
// checks what ended up stored, however it was written.
const mongoose = require('mongoose');
const { createFakeCaptureModel } = require('./fakeCaptureModel');
const { ids, documentArray } = require('./helpers');

const categoryId = '64b0000000000000000000c1';
const categories = { [categoryId]: { _id: categoryId, name: 'Food', budget: 100 } };
const users = {
  [ids.owner]: { _id: ids.owner, name: 'Owner' },
  [ids.member]: { _id: ids.member, name: 'Member' },
};

const newId = () => String(new mongoose.Types.ObjectId());
const plain = (value) => (value?._bsontype === 'ObjectId' ? String(value) : value);

function createFakeListModel() {
  const hydrate = (record) => {
    // As Mongoose does, `save` sends the changes made to the array, not the array:
    // what another request stored meanwhile stays, and a push can repeat it.
    const changes = [];
    const expenses = documentArray(record.expenses ?? []);
    const change = (operator, id, local) => {
      changes.push({ [operator]: { expenses: String(id) } });
      local();
    };
    Object.defineProperties(expenses, {
      push: { value: (id) => change('$push', id, () => Array.prototype.push.call(expenses, id)) },
      addToSet: {
        value: (id) => change('$addToSet', id, () => {
          if (!expenses.some((item) => String(item) === String(id))) Array.prototype.push.call(expenses, id);
        }),
      },
      pull: {
        value: (id) => change('$pull', id, () => {
          const index = expenses.findIndex((item) => String(item) === String(id));
          if (index >= 0) expenses.splice(index, 1);
        }),
      },
    });
    const list = {
      ...record,
      expenses,
      categories: [...(record.categories ?? [])],
      populate: async (path) => {
        if (path === 'categories') list.categories = list.categories.map((c) => categories[c] ?? c);
        return list;
      },
      save: () => model.write('save', [record._id], () => {
        changes.splice(0).forEach((update) => model.patch(record._id, update));
        return list;
      }),
    };
    return list;
  };

  const model = createFakeCaptureModel((fields) => ({ ...fields, _id: fields._id ?? newId() }), { hydrate });
  return model;
}

function createFakeExpenseModel(listModel) {
  const Real = jest.requireActual('../models/expense');
  const build = (fields) => {
    const record = new Real(fields).toObject();
    return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, plain(value)]));
  };
  const hydrate = (record, paths) => {
    const expense = { ...record };
    if (paths.includes('category')) expense.category = categories[record.category] ?? null;
    if (paths.includes('createdBy')) expense.createdBy = users[record.createdBy] ?? null;
    if (paths.includes('listId')) {
      expense.listId = listModel().stored().find((list) => String(list._id) === record.listId) ?? null;
    }
    return expense;
  };

  const store = createFakeCaptureModel(build, { hydrate });

  const add = (fields) => {
    if (fields._id && store.stored().some((doc) => String(doc._id) === String(fields._id))) {
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    }
    return store.insert({ ...fields });
  };

  function Expense(data) {
    Object.assign(this, data, { _id: data._id ?? newId() });
    this.save = () => store.write('save', [data], () => {
      add({ ...data, _id: this._id });
      return this;
    });
  }

  return Object.assign(Expense, store, {
    create: jest.fn((fields) => store.write('save', [fields], () => add(fields))),
  });
}

module.exports = { categoryId, createFakeListModel, createFakeExpenseModel };
