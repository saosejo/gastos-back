const request = require('supertest');

jest.mock('../models/user', () => {
  const User = jest.fn();
  User.findOne = jest.fn();
  User.findByIdAndUpdate = jest.fn();
  return User;
});
jest.mock('../models/list', () => {
  const List = jest.fn();
  List.find = jest.fn();
  List.findById = jest.fn();
  List.findByIdAndUpdate = jest.fn();
  List.exists = jest.fn();
  return List;
});
jest.mock('../models/expense', () => {
  const Expense = jest.fn();
  Expense.find = jest.fn();
  Expense.findById = jest.fn();
  Expense.findByIdAndDelete = jest.fn();
  Expense.findByIdAndUpdate = jest.fn();
  Expense.deleteMany = jest.fn();
  return Expense;
});
jest.mock('../models/category', () => {
  const Category = jest.fn();
  Category.findById = jest.fn();
  Category.findByIdAndUpdate = jest.fn();
  Category.findByIdAndDelete = jest.fn();
  return Category;
});
jest.mock('../models/recurrence', () => jest.fn());

const User = require('../models/user');
const List = require('../models/list');
const Expense = require('../models/expense');
const Category = require('../models/category');
const Recurrence = require('../models/recurrence');
const { createApp } = require('../app');
const { authHeaderFor, populatable, ids, aList } = require('./helpers');

const app = createApp();

const as = (userId) => ({ Authorization: authHeaderFor(userId) });

/** Makes `new Model(doc)` return `doc` plus an `_id` and a `save` that resolves. */
const mockConstructor = (Model, _id) =>
  Model.mockImplementation(function (doc) {
    Object.assign(this, doc, { _id });
    this.save = jest.fn().mockResolvedValue(this);
  });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('authentication on list routes', () => {
  it.each([
    ['get', '/api/list/getlists/u1'],
    ['get', `/api/list/expenses/${ids.list}`],
    ['post', '/api/list/createList'],
    ['post', '/api/list/expenses'],
    ['post', `/api/list/lists/${ids.list}/share`],
    ['delete', `/api/list/expenses/${ids.expense}`],
    ['put', `/api/list/expenses/${ids.expense}`],
    ['post', `/api/list/lists/${ids.list}/categories`],
    ['put', `/api/list/lists/${ids.list}/categories/c1`],
    ['delete', `/api/list/lists/${ids.list}/categories/c1`],
  ])('%s %s requires a token', async (method, url) => {
    expect((await request(app)[method](url)).status).toBe(401);
  });

  it('no longer has the route that replaced all categories of a list', async () => {
    const res = await request(app).put(`/api/list/lists/${ids.list}/categories`).set(as(ids.owner)).send({ categories: [] });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/list/lists/:listId/share', () => {
  const share = (userId, body = { userId: 'friend@example.com' }) =>
    request(app).post(`/api/list/lists/${ids.list}/share`).set(as(userId)).send(body);

  beforeEach(() => {
    List.findById.mockResolvedValue(aList());
    User.findOne.mockResolvedValue({ _id: 'friend-id' });
    List.findByIdAndUpdate.mockReturnValue(populatable(aList()));
    User.findByIdAndUpdate.mockResolvedValue({});
  });

  it('lets the owner share the list', async () => {
    expect((await share(ids.owner)).status).toBe(200);
    expect(List.findByIdAndUpdate).toHaveBeenCalled();
  });

  it.each([
    ['a member', ids.member],
    ['a stranger', ids.stranger],
  ])('refuses %s', async (_label, userId) => {
    const res = await share(userId);
    expect(res.status).toBe(403);
    expect(User.findOne).not.toHaveBeenCalled();
    expect(List.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('answers 404 for a list that does not exist', async () => {
    List.findById.mockResolvedValue(null);
    expect((await share(ids.owner)).status).toBe(404);
  });

  it('rejects an email that is not text', async () => {
    const res = await share(ids.owner, { userId: { $ne: null } });
    expect(res.status).toBe(400);
    expect(User.findOne).not.toHaveBeenCalled();
  });

  it('answers 404 when nobody has that email', async () => {
    User.findOne.mockResolvedValue(null);
    expect((await share(ids.owner)).status).toBe(404);
  });
});

describe('GET /api/list/expenses/:listId', () => {
  const getExpenses = (userId, listId = ids.list) =>
    request(app).get(`/api/list/expenses/${listId}`).set(as(userId));

  beforeEach(() => {
    List.findById.mockResolvedValue(aList());
    Expense.find.mockResolvedValue([{ _id: 'e1', amount: 5 }]);
  });

  it.each([
    ['the owner', ids.owner],
    ['a member', ids.member],
  ])('returns the expenses to %s', async (_label, userId) => {
    const res = await getExpenses(userId);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(Expense.find).toHaveBeenCalledWith({ listId: ids.list });
  });

  it('refuses a stranger without reading expenses', async () => {
    expect((await getExpenses(ids.stranger)).status).toBe(403);
    expect(Expense.find).not.toHaveBeenCalled();
  });

  it('answers 404 for an invalid list ID', async () => {
    expect((await getExpenses(ids.owner, 'undefined')).status).toBe(404);
  });
});

describe('POST /api/list/expenses', () => {
  const food = { _id: 'c1', name: 'Food' };
  const addExpense = (userId, body = {}) =>
    request(app)
      .post('/api/list/expenses')
      .set(as(userId))
      .send({ listId: ids.list, amount: '12.5', description: 'Lunch', category: { name: 'Food' }, ...body });

  beforeEach(() => {
    mockConstructor(Expense, 'new-expense');
    List.findById.mockResolvedValue(aList({ categories: [food] }));
    Expense.findById.mockReturnValue({ populate: () => populatable({ _id: 'new-expense', amount: 12.5 }) });
  });

  it('lets a member add an expense', async () => {
    const res = await addExpense(ids.member);
    expect(res.status).toBe(201);
    expect(Expense).toHaveBeenCalledWith(expect.objectContaining({ createdBy: ids.member, category: 'c1', amount: 12.5 }));
  });

  it('refuses a stranger and saves nothing', async () => {
    const res = await addExpense(ids.stranger);
    expect(res.status).toBe(403);
    expect(Expense).not.toHaveBeenCalled();
  });

  it('answers 404 when the list ID is missing', async () => {
    expect((await addExpense(ids.owner, { listId: undefined })).status).toBe(404);
  });

  it('rejects an amount that is not a number', async () => {
    expect((await addExpense(ids.owner, { amount: 'abc' })).status).toBe(400);
  });

  it('rejects a category that is not in the list', async () => {
    expect((await addExpense(ids.owner, { category: { name: 'Rent' } })).status).toBe(400);
  });
});

describe.each([
  ['DELETE', 'delete'],
  ['PUT', 'put'],
])('%s /api/list/expenses/:expenseId', (_label, method) => {
  const body = { description: 'Lunch', amount: 5, category: { name: 'Food' }, date: '2025-03-01' };
  const call = (userId) =>
    request(app)[method](`/api/list/expenses/${ids.expense}`).set(as(userId)).send(body);

  const storedExpense = (overrides = {}) => ({
    _id: ids.expense,
    createdBy: ids.member,
    listId: aList(),
    ...overrides,
  });

  beforeEach(() => {
    Expense.findById.mockReturnValue(populatable(storedExpense()));
    List.findByIdAndUpdate.mockResolvedValue({});
    Expense.findByIdAndDelete.mockResolvedValue({});
    List.findById.mockReturnValue(populatable(aList({ categories: [{ _id: 'c1', name: 'Food' }] })));
    Expense.findByIdAndUpdate.mockReturnValue({ populate: () => populatable({ _id: ids.expense }) });
  });

  it.each([
    ['the list owner', ids.owner],
    ['a member', ids.member],
  ])('lets %s do it', async (_who, userId) => {
    expect((await call(userId)).status).toBe(200);
  });

  it('refuses a user outside the list', async () => {
    const res = await call(ids.stranger);
    expect(res.status).toBe(403);
    expect(Expense.findByIdAndDelete).not.toHaveBeenCalled();
    expect(Expense.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('refuses the creator of an expense once they no longer have access to the list', async () => {
    Expense.findById.mockReturnValue(populatable(storedExpense({ createdBy: ids.stranger })));
    expect((await call(ids.stranger)).status).toBe(403);
  });

  it('refuses when the list of the expense no longer exists', async () => {
    Expense.findById.mockReturnValue(populatable(storedExpense({ listId: null })));
    expect((await call(ids.owner)).status).toBe(403);
  });

  it('answers 404 for an expense that does not exist', async () => {
    Expense.findById.mockReturnValue(populatable(null));
    expect((await call(ids.owner)).status).toBe(404);
  });
});

describe('POST /api/list/createList', () => {
  const create = (body) => request(app).post('/api/list/createList').set(as(ids.owner)).send(body);

  beforeEach(() => {
    mockConstructor(List, ids.list);
    mockConstructor(Category, 'new-category');
    mockConstructor(Recurrence, 'new-recurrence');
  });

  it('creates the list for the logged in user', async () => {
    const res = await create({ name: 'Trip', budget: 100, categories: [{ name: 'Food', budget: 50 }] });
    expect(res.status).toBe(201);
    expect(List).toHaveBeenCalledWith(expect.objectContaining({ name: 'Trip', createdBy: ids.owner, categories: ['new-category'] }));
  });

  it('ignores category and recurrence IDs sent by the client', async () => {
    await create({ name: 'Trip', categories: [{ _id: 'someone-elses-category', name: 'Food' }], recurrence: 'someone-elses-recurrence' });

    expect(Category).toHaveBeenCalledWith({ name: 'Food', budget: 0 });
    const listArgs = List.mock.calls[0][0];
    expect(listArgs.categories).toEqual(['new-category']);
    expect(listArgs.recurrence).toBeUndefined();
  });

  it('creates a recurrence from the data sent', async () => {
    await create({ name: 'Trip', categories: [], recurrence: { type: 'Recurring', period: 'monthly' } });
    expect(Recurrence).toHaveBeenCalledWith(expect.objectContaining({ type: 'Recurring', period: 'monthly' }));
    expect(List.mock.calls[0][0].recurrence).toBe('new-recurrence');
  });

  it.each([
    ['no name', { categories: [] }],
    ['a category without a name', { name: 'Trip', categories: [{ budget: 5 }] }],
    ['categories that are not a list', { name: 'Trip', categories: 'Food' }],
  ])('rejects %s', async (_label, body) => {
    expect((await create(body)).status).toBe(400);
    expect(List).not.toHaveBeenCalled();
  });
});

describe('category routes', () => {
  const url = `/api/list/lists/${ids.list}/categories`;

  beforeEach(() => {
    List.findById.mockResolvedValue(aList({ categories: ['c1'] }));
  });

  it('lets a member add a category', async () => {
    mockConstructor(Category, 'new-category');
    const res = await request(app).post(url).set(as(ids.member)).send({ category: { name: 'Food', budget: 10 } });
    expect(res.status).toBe(201);
    expect(Category).toHaveBeenCalledWith({ name: 'Food', budget: 10 });
  });

  it('refuses a stranger on every category route', async () => {
    const calls = [
      request(app).post(url).set(as(ids.stranger)).send({ category: { name: 'Food' } }),
      request(app).put(`${url}/c1`).set(as(ids.stranger)).send({ name: 'Food', budget: 1 }),
      request(app).delete(`${url}/c1`).set(as(ids.stranger)),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(403);
    }
    expect(Category.findById).not.toHaveBeenCalled();
    expect(Expense.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects a category without a name', async () => {
    const res = await request(app).post(url).set(as(ids.owner)).send({ category: { budget: 5 } });
    expect(res.status).toBe(400);
  });
});
