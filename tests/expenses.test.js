const request = require('supertest');

jest.mock('../models/list', () => ({ findById: jest.fn() }));
jest.mock('../models/expense', () => {
  const Expense = jest.fn();
  Expense.findById = jest.fn();
  return Expense;
});

const List = require('../models/list');
const Expense = require('../models/expense');
const { createApp } = require('../app');
const { authHeaderFor, mockConstructor, ids, aList } = require('./helpers');
const { validAmounts, invalidAmounts, validDates, invalidDates } = require('./expenseCases');

const app = createApp();

describe('POST /api/list/expenses', () => {
  const food = { _id: 'c1', name: 'Food' };
  const removedInMarch = { ...food, removedFrom: new Date('2025-03-01T00:00:00.000Z') };
  const stored = { _id: 'new-expense', amount: 12.5, category: food, createdBy: { _id: ids.member, name: 'Member' } };

  let list;
  let populateCategory;
  let populateCreator;

  const addExpense = (userId, body = {}) =>
    request(app)
      .post('/api/list/expenses')
      .set({ Authorization: authHeaderFor(userId) })
      .send({ listId: ids.list, amount: '12.5', description: 'Lunch', category: { name: 'Food' }, ...body });

  /** The data the route gave to `new Expense(...)`. */
  const savedData = () => Expense.mock.calls[0][0];
  /** The expense document the route created. */
  const newExpense = () => Expense.mock.contexts[0];

  const useList = (overrides) => {
    list = aList({ categories: [food], expenses: ['old-expense'], ...overrides });
    List.findById.mockResolvedValue(list);
  };

  const expectNothingWritten = () => {
    expect(Expense).not.toHaveBeenCalled();
    expect(list.save).not.toHaveBeenCalled();
    expect(list.expenses).toEqual(['old-expense']);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockConstructor(Expense, 'new-expense');
    useList();
    populateCreator = jest.fn().mockResolvedValue(stored);
    populateCategory = jest.fn().mockReturnValue({ populate: populateCreator });
    Expense.findById.mockReturnValue({ populate: populateCategory });
  });

  describe('success', () => {
    it.each([
      ['the owner', ids.owner],
      ['a member', ids.member],
    ])('lets %s add an expense', async (_who, userId) => {
      const res = await addExpense(userId, { date: '2025-03-15' });

      expect(res.status).toBe(201);
      expect(savedData()).toEqual({
        description: 'Lunch',
        amount: 12.5,
        date: new Date('2025-03-15T12:00:00.000Z'),
        listId: ids.list,
        createdBy: userId,
        category: 'c1',
      });
    });

    it('answers with the stored expense, category and creator populated', async () => {
      const res = await addExpense(ids.member);

      expect(res.status).toBe(201);
      expect(res.body).toEqual(stored);
      expect(Expense.findById).toHaveBeenCalledWith('new-expense');
      expect(populateCategory).toHaveBeenCalledWith('category');
      expect(populateCreator).toHaveBeenCalledWith('createdBy');
    });

    it('saves the expense, then adds it to the list and saves the list', async () => {
      await addExpense(ids.owner);

      expect(newExpense().save).toHaveBeenCalledTimes(1);
      expect(list.expenses).toEqual(['old-expense', 'new-expense']);
      expect(list.save).toHaveBeenCalledTimes(1);
      expect(newExpense().save.mock.invocationCallOrder[0]).toBeLessThan(list.save.mock.invocationCallOrder[0]);
    });

    // Another request may have linked it while this one was saving.
    it('does not list the expense twice', async () => {
      useList({ expenses: ['old-expense', 'new-expense'] });

      expect((await addExpense(ids.owner)).status).toBe(201);
      expect(list.expenses).toEqual(['old-expense', 'new-expense']);
    });

    it('takes the list from the access check and loads its categories', async () => {
      await addExpense(ids.owner);

      expect(List.findById).toHaveBeenCalledTimes(1);
      expect(List.findById).toHaveBeenCalledWith(ids.list);
      expect(list.populate).toHaveBeenCalledWith('categories');
    });

    it('accepts the request the frontend sends', async () => {
      const res = await addExpense(ids.member, {
        _id: '3f2b8c1e-0000-4000-8000-000000000000',
        amount: 12.5,
        category: { _id: '', name: 'Food', budget: 0 },
        date: '2025-03-15',
        createdBy: { _id: '', name: '', email: '' },
      });

      expect(res.status).toBe(201);
    });

    // The non-empty description rule belongs to editing and to accepting a capture only.
    it('still takes an expense without a description', async () => {
      expect((await addExpense(ids.owner, { description: undefined })).status).toBe(201);
    });

    it('ignores the creator and category ID sent by the client', async () => {
      await addExpense(ids.member, { createdBy: ids.stranger, category: { _id: 'other-category', name: 'Food' } });

      expect(savedData()).toMatchObject({ createdBy: ids.member, category: 'c1' });
    });
  });

  describe('amount', () => {
    it.each(validAmounts)('accepts %p as %p', async (amount, expected) => {
      expect((await addExpense(ids.owner, { amount })).status).toBe(201);
      expect(savedData().amount).toBe(expected);
    });

    it.each([...invalidAmounts, 0, '', null, undefined].map((v) => [v]))('rejects %p', async (amount) => {
      const res = await addExpense(ids.owner, { amount });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: 'A valid amount is required' });
      expectNothingWritten();
    });
  });

  describe('date', () => {
    it.each(validDates)('stores %p at noon UTC', async (date) => {
      expect((await addExpense(ids.owner, { date })).status).toBe(201);
      expect(savedData().date).toEqual(new Date(`${date}T12:00:00.000Z`));
    });

    // The deployed frontend sends an empty date when the field is cleared.
    it.each([[undefined], [null], ['']])('is the current time when the date is %p', async (date) => {
      const before = Date.now();
      await addExpense(ids.owner, { date });
      const after = Date.now();

      expect(savedData().date.getTime()).toBeGreaterThanOrEqual(before);
      expect(savedData().date.getTime()).toBeLessThanOrEqual(after);
    });

    it.each(invalidDates.map((v) => [v]))('rejects %p', async (date) => {
      const res = await addExpense(ids.owner, { date });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: expect.stringMatching(/date/i) });
      expectNothingWritten();
    });
  });

  describe('category', () => {
    it.each([
      ['a name that is not in the list', { name: 'Rent' }],
      ['a name in another case', { name: 'food' }],
      ['no name', {}],
      ['no category', undefined],
    ])('rejects %s', async (_label, category) => {
      const res = await addExpense(ids.owner, { category });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: 'Category not found in the list' });
      expectNothingWritten();
    });

    it('accepts a removed category for a date before the month it was removed in', async () => {
      useList({ categories: [removedInMarch] });

      expect((await addExpense(ids.owner, { date: '2025-02-28' })).status).toBe(201);
      expect(savedData().category).toBe('c1');
    });

    it.each([
      ['the first day of the removal month', '2025-03-01'],
      ['a later date', '2025-04-10'],
      ['no date, so today', undefined],
    ])('rejects a removed category for %s', async (_label, date) => {
      useList({ categories: [removedInMarch] });

      expect((await addExpense(ids.owner, { date })).status).toBe(400);
      expectNothingWritten();
    });
  });

  describe('access', () => {
    it('refuses a stranger and saves nothing', async () => {
      expect((await addExpense(ids.stranger)).status).toBe(403);
      expectNothingWritten();
    });

    it.each([
      ['amount', 'abc'],
      ['date', 'soon'],
    ])('checks access before looking at the %s', async (field, value) => {
      expect((await addExpense(ids.stranger, { [field]: value })).status).toBe(403);
    });

    it.each([[undefined], ['not-an-id']])('answers 404 when the list ID is %p', async (listId) => {
      expect((await addExpense(ids.owner, { listId })).status).toBe(404);
      expectNothingWritten();
    });

    it('answers 404 for a list that does not exist', async () => {
      List.findById.mockResolvedValue(null);

      expect((await addExpense(ids.owner)).status).toBe(404);
      expect(Expense).not.toHaveBeenCalled();
    });

    it('requires a token', async () => {
      const res = await request(app).post('/api/list/expenses').send({ listId: ids.list });

      expect(res.status).toBe(401);
      expect(List.findById).not.toHaveBeenCalled();
    });
  });

  describe('failures', () => {
    const failure = new Error('database down');
    const expectServerError = async () => {
      const res = await addExpense(ids.owner);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ message: 'Internal server error' });
    };

    it('answers 500 and writes nothing when the categories cannot be loaded', async () => {
      list.populate.mockRejectedValue(failure);

      await expectServerError();
      expectNothingWritten();
    });

    it('answers 500 and leaves the list alone when the expense cannot be saved', async () => {
      Expense.mockImplementation(function () {
        this.save = jest.fn().mockRejectedValue(failure);
      });

      await expectServerError();
      expect(list.save).not.toHaveBeenCalled();
      expect(list.expenses).toEqual(['old-expense']);
    });

    it('answers 500 when the list cannot be saved', async () => {
      list.save.mockRejectedValue(failure);

      await expectServerError();
    });

    it('answers 500 when the new expense cannot be read back', async () => {
      populateCreator.mockRejectedValue(failure);

      await expectServerError();
    });
  });
});
