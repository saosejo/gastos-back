const request = require('supertest');

jest.mock('../models/user', () => ({ updateMany: jest.fn() }));
jest.mock('../models/list', () => ({ findById: jest.fn(), exists: jest.fn(), findByIdAndDelete: jest.fn() }));
jest.mock('../models/expense', () => ({ exists: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() }));
jest.mock('../models/category', () => {
  const Category = jest.fn();
  Category.findByIdAndUpdate = jest.fn();
  Category.findByIdAndDelete = jest.fn();
  return Category;
});
jest.mock('../models/recurrence', () => ({ findByIdAndDelete: jest.fn() }));

const User = require('../models/user');
const List = require('../models/list');
const Expense = require('../models/expense');
const Category = require('../models/category');
const Recurrence = require('../models/recurrence');
const { createApp } = require('../app');
const { findCategoryFor, removalMonth } = require('../service/categories');
const { authHeaderFor, ids, aList } = require('./helpers');

const app = createApp();
const as = (userId) => ({ Authorization: authHeaderFor(userId) });

/** A mongoose-like array of populated categories. */
const categoriesOf = (...items) => {
  const array = [...items];
  array.pull = jest.fn();
  return array;
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('DELETE /api/list/lists/:listId', () => {
  const remove = (userId) => request(app).delete(`/api/list/lists/${ids.list}`).set(as(userId));

  beforeEach(() => {
    List.findById.mockResolvedValue(aList({ categories: ['c1'], recurrence: 'r1' }));
  });

  it('requires a token', async () => {
    expect((await request(app).delete(`/api/list/lists/${ids.list}`)).status).toBe(401);
  });

  it.each([['a member', ids.member], ['a stranger', ids.stranger]])('refuses %s', async (_, userId) => {
    expect((await remove(userId)).status).toBe(403);
    expect(List.findByIdAndDelete).not.toHaveBeenCalled();
    expect(Expense.deleteMany).not.toHaveBeenCalled();
  });

  it('deletes the list with its expenses, categories and recurrence', async () => {
    expect((await remove(ids.owner)).status).toBe(200);
    expect(Expense.deleteMany).toHaveBeenCalledWith({ listId: ids.list });
    expect(Category.findByIdAndDelete).toHaveBeenCalledWith('c1');
    expect(Recurrence.findByIdAndDelete).toHaveBeenCalledWith('r1');
    expect(User.updateMany).toHaveBeenCalledWith({ sharedLists: ids.list }, { $pull: { sharedLists: ids.list } });
    expect(List.findByIdAndDelete).toHaveBeenCalledWith(ids.list);
  });
});

describe('DELETE /api/list/lists/:listId/categories/:categoryId', () => {
  const food = { _id: 'food', name: 'Food' };
  const others = { _id: 'others', name: 'Others' };
  let list;

  const remove = (categoryId = 'food') =>
    request(app).delete(`/api/list/lists/${ids.list}/categories/${categoryId}`).set(as(ids.member));

  /** Says whether the category has expenses this month and before it. */
  const expenses = ({ current, earlier }) =>
    Expense.exists.mockImplementation(async (query) => (query.date.$gte ? current : earlier));

  beforeEach(() => {
    list = aList({ categories: categoriesOf(food, others) });
    List.findById.mockResolvedValue(list);
  });

  it('moves only this month to Others and keeps the category for earlier months', async () => {
    expenses({ current: true, earlier: true });

    const res = await remove();

    expect(res.body).toEqual({ keptForHistory: true });
    const [query, change] = Expense.updateMany.mock.calls[0];
    expect(query).toMatchObject({ listId: ids.list, category: 'food' });
    expect(query.date.$gte.getUTCDate()).toBe(1);
    expect(change).toEqual({ category: 'others' });
    expect(Category.findByIdAndUpdate).toHaveBeenCalledWith('food', { removedFrom: query.date.$gte });
    expect(list.categories.pull).not.toHaveBeenCalled();
    expect(Expense.deleteMany).not.toHaveBeenCalled();
  });

  it('removes a category with no earlier expenses', async () => {
    expenses({ current: false, earlier: false });

    expect((await remove()).body).toEqual({ keptForHistory: false });
    expect(list.categories.pull).toHaveBeenCalledWith('food');
    expect(Category.findByIdAndDelete).toHaveBeenCalledWith('food');
    expect(Expense.updateMany).not.toHaveBeenCalled();
  });

  it('creates Others when the list has none', async () => {
    list.categories = categoriesOf(food);
    Category.mockImplementation(function (doc) {
      this.save = jest.fn().mockResolvedValue({ ...doc, _id: 'new-others' });
    });
    expenses({ current: true, earlier: false });

    expect((await remove()).status).toBe(200);
    expect(Expense.updateMany.mock.calls[0][1]).toEqual({ category: 'new-others' });
  });

  it('will not delete Others while it has expenses this month', async () => {
    expenses({ current: true, earlier: false });

    expect((await remove('others')).status).toBe(400);
    expect(list.categories.pull).not.toHaveBeenCalled();
  });

  it('answers 404 for a category of another list', async () => {
    expect((await remove('elsewhere')).status).toBe(404);
  });
});

describe('removed categories', () => {
  const removed = { name: 'Food', removedFrom: new Date('2026-12-01T00:00:00Z') };

  it('take expenses dated before the removal only', () => {
    expect(findCategoryFor([removed], 'Food', new Date('2026-11-30T12:00:00Z'))).toBe(removed);
    expect(findCategoryFor([removed], 'Food', new Date('2026-12-01T12:00:00Z'))).toBeUndefined();
  });

  it('apply from the month the client is in, if that month can be current', () => {
    const now = new Date('2027-01-01T02:00:00Z');
    expect(removalMonth('2026-12-01', now).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(removalMonth('2020-01-01', now).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('PUT /api/list/lists/:listId/categories/:categoryId', () => {
  const rename = (name, categoryId = 'food') =>
    request(app)
      .put(`/api/list/lists/${ids.list}/categories/${categoryId}`)
      .set(as(ids.member))
      .send({ name, budget: 20 });

  /** A list as loaded: category ids until `populate` swaps in the documents. */
  beforeEach(() => {
    const documents = categoriesOf(
      { _id: 'food', name: 'Food' },
      { _id: 'fun', name: 'Fun' },
      { _id: 'old', name: 'Travel', removedFrom: new Date('2026-12-01') }
    );
    const list = aList({ categories: ['food', 'fun', 'old'] });
    list.populate = jest.fn(async () => Object.assign(list, { categories: documents }));
    List.findById.mockResolvedValue(list);
    Category.findById = jest.fn().mockResolvedValue({ _id: 'food', name: 'Food' });
    Category.findByIdAndUpdate.mockImplementation(async (_id, changes) => ({ _id, ...changes }));
  });

  it.each(['Fun', 'fun', ' Fun ', 'Travel'])('refuses the name "%s" of another category', async (name) => {
    expect((await rename(name)).status).toBe(400);
    expect(Category.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it.each(['Food', 'FOOD', 'Groceries'])('accepts "%s"', async (name) => {
    const res = await rename(name);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name, budget: 20 });
  });
});
