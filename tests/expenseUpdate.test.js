const request = require('supertest');

jest.mock('../models/list', () => ({ findById: jest.fn() }));
jest.mock('../models/expense', () => ({ findById: jest.fn(), findByIdAndUpdate: jest.fn() }));

const List = require('../models/list');
const Expense = require('../models/expense');
const { createApp } = require('../app');
const { authHeaderFor, populatable, ids, aList } = require('./helpers');
const { validAmounts, invalidAmounts, validDates, invalidDates } = require('./expenseCases');

const app = createApp();

describe('PUT /api/list/expenses/:expenseId', () => {
  const food = { _id: 'c1', name: 'Food' };
  const removedInMarch = { ...food, removedFrom: new Date('2025-03-01T00:00:00.000Z') };
  const updated = { _id: ids.expense, amount: 12.5, category: food };
  const valid = { description: 'Lunch', amount: 12.5, category: { name: 'Food' }, date: '2025-03-15' };

  let populateCategory;
  let populateCreator;

  const update = (changes = {}, userId = ids.member) =>
    request(app)
      .put(`/api/list/expenses/${ids.expense}`)
      .set({ Authorization: authHeaderFor(userId) })
      .send({ ...valid, ...changes });

  /** The data the route gave to `findByIdAndUpdate`. */
  const writtenData = () => Expense.findByIdAndUpdate.mock.calls[0][1];

  const useCategories = (categories) =>
    List.findById.mockReturnValue(populatable(aList({ categories })));

  const expectNothingWritten = () => expect(Expense.findByIdAndUpdate).not.toHaveBeenCalled();

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    Expense.findById.mockReturnValue(populatable({ _id: ids.expense, listId: aList() }));
    useCategories([food]);
    populateCreator = jest.fn().mockResolvedValue(updated);
    populateCategory = jest.fn().mockReturnValue({ populate: populateCreator });
    Expense.findByIdAndUpdate.mockReturnValue({ populate: populateCategory });
  });

  describe('success', () => {
    it('writes the trimmed description, the amount, the category ID and the date at noon UTC', async () => {
      const res = await update({ description: '  Dinner  ' });

      expect(res.status).toBe(200);
      expect(Expense.findByIdAndUpdate).toHaveBeenCalledWith(
        ids.expense,
        { description: 'Dinner', amount: 12.5, category: 'c1', date: new Date('2025-03-15T12:00:00.000Z') },
        { new: true }
      );
    });

    it('accepts the request the frontend sends', async () => {
      const res = await update({ category: { _id: '', name: 'Food', budget: 0 } });

      expect(res.status).toBe(200);
    });

    it('answers with the updated expense, category and creator populated', async () => {
      const res = await update();

      expect(res.body).toEqual(updated);
      expect(populateCategory).toHaveBeenCalledWith('category');
      expect(populateCreator).toHaveBeenCalledWith('createdBy');
    });

    it('takes the categories from the list of the stored expense, not from the body', async () => {
      await update({ listId: 'another-list' });

      expect(List.findById).toHaveBeenCalledWith(ids.list);
    });

    it('does not write fields the client may not change', async () => {
      await update({ createdBy: ids.stranger, listId: 'another-list', _id: 'other' });

      expect(Object.keys(writtenData()).sort()).toEqual(['amount', 'category', 'date', 'description']);
    });
  });

  describe('required fields', () => {
    it.each([
      ['description', undefined],
      ['description', '   '],
      ['description', 5],
      ['amount', undefined],
      ['amount', null],
      ['amount', ''],
      ['amount', 0],
      ['category', undefined],
      ['date', undefined],
      ['date', null],
      ['date', ''],
    ])('rejects %s %p', async (field, value) => {
      const res = await update({ [field]: value });

      expect(res.status).toBe(400);
      expectNothingWritten();
    });
  });

  describe('amount', () => {
    it.each(validAmounts)('accepts %p as %p', async (amount, expected) => {
      expect((await update({ amount })).status).toBe(200);
      expect(writtenData().amount).toBe(expected);
    });

    it.each(invalidAmounts.map((v) => [v]))('rejects %p', async (amount) => {
      const res = await update({ amount });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: 'A valid amount is required' });
      expectNothingWritten();
    });
  });

  describe('date', () => {
    it.each(validDates)('stores %p at noon UTC', async (date) => {
      expect((await update({ date })).status).toBe(200);
      expect(writtenData().date).toEqual(new Date(`${date}T12:00:00.000Z`));
    });

    it.each(invalidDates.map((v) => [v]))('rejects %p', async (date) => {
      const res = await update({ date });

      expect(res.status).toBe(400);
      // `0` and `false` may be refused as a missing field instead.
      if (date) expect(res.body.message).toMatch(/date/i);
      expectNothingWritten();
    });
  });

  describe('category', () => {
    it.each([
      ['a name that is not in the list', { name: 'Rent' }],
      ['a category sent as text', 'Food'],
    ])('rejects %s', async (_label, category) => {
      const res = await update({ category });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: 'Category not found in the list' });
      expectNothingWritten();
    });

    it('accepts a removed category for a date before the month it was removed in', async () => {
      useCategories([removedInMarch]);

      expect((await update({ date: '2025-02-28' })).status).toBe(200);
    });

    it('rejects a removed category from the month it was removed in', async () => {
      useCategories([removedInMarch]);

      expect((await update({ date: '2025-03-01' })).status).toBe(400);
      expectNothingWritten();
    });
  });

  describe('failures', () => {
    it.each([
      ['the expense cannot be read', () => Expense.findById.mockImplementation(() => { throw new Error('down'); })],
      ['the categories cannot be read', () => List.findById.mockImplementation(() => { throw new Error('down'); })],
      ['the update fails', () => populateCreator.mockRejectedValue(new Error('down'))],
    ])('answers 500 when %s', async (_label, breakIt) => {
      breakIt();

      const res = await update();

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ message: 'Internal server error' });
    });
  });
});
