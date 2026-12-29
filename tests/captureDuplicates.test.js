jest.mock('../models/capture', () => {
  const Real = jest.requireActual('../models/capture');
  return require('./fakeCaptureModel').createFakeCaptureModel((fields) => new Real(fields).toObject());
});
jest.mock('../models/list', () => require('./fakeListModels').createFakeListModel());
jest.mock('../models/expense', () =>
  require('./fakeListModels').createFakeExpenseModel(() => require('../models/list')));
jest.mock('../models/user', () => ({}));
jest.mock('../models/category', () => ({}));
jest.mock('../models/recurrence', () => ({}));

const Expense = require('../models/expense');
const { ids } = require('./helpers');
const {
  NOW, HOUR, listIds, categoryId, seedCapture, resetWorld, inbox, expenses,
} = require('./captureReviewSupport');

beforeEach(resetWorld);
afterEach(() => jest.useRealTimers());

/** Payment and arrival times some hours before now. */
const hoursAgo = (hours) => {
  const time = new Date(NOW.getTime() - hours * HOUR);
  return { occurredAt: time, receivedAt: time, occurredOn: time.toISOString().slice(0, 10) };
};

const seedExpense = (overrides = {}) =>
  Expense.insert({
    listId: listIds.own,
    createdBy: ids.owner,
    amount: 12.5,
    description: 'Lunch',
    category: categoryId,
    date: new Date('2026-12-29T12:00:00.000Z'),
    ...overrides,
  });

/** The flag of the capture with this ID, as the inbox shows it. */
const flagOf = async ({ _id }) => {
  const res = await inbox();
  expect(res.status).toBe(200);
  return res.body.find((item) => item._id === String(_id)).possibleDuplicate;
};

describe('possibleDuplicate', () => {
  it('is false for a capture that resembles nothing, itself included', async () => {
    expect(await flagOf(seedCapture())).toBe(false);
  });

  describe('against other captures', () => {
    it.each([
      ['the same merchant', {}],
      ['the merchant in another case and spacing', { merchant: '  CORNER   shop ' }],
      ['no merchant', { merchant: undefined }],
      ['another text', { text: 'different' }],
      ['an accepted one', { status: 'accepted', text: undefined }],
      ['23 hours between them', hoursAgo(23)],
    ])('is true for the same amount with %s', async (_, other) => {
      const capture = seedCapture();
      seedCapture(other);

      expect(await flagOf(capture)).toBe(true);
    });

    it('is true when this capture is the one without a merchant', async () => {
      const capture = seedCapture({ merchant: undefined });
      seedCapture();

      expect(await flagOf(capture)).toBe(true);
    });

    it.each([
      ['another amount', { amount: 12.51 }],
      ['another merchant', { merchant: 'Book Shop' }],
      ['an ignored one', { status: 'ignored' }],
      ['one of another user', { userId: ids.member }],
      ['one three days earlier', hoursAgo(72)],
    ])('is false with %s', async (_, other) => {
      const capture = seedCapture();
      seedCapture(other);

      expect(await flagOf(capture)).toBe(false);
    });

    it('flags both of a pair and hides neither', async () => {
      seedCapture();
      seedCapture();

      const res = await inbox();

      expect(res.body.map((item) => item.possibleDuplicate)).toEqual([true, true]);
    });
  });

  describe('without an amount', () => {
    const noAmount = (overrides) => seedCapture({ amount: null, ...overrides });

    it('is false even for identical text', async () => {
      const capture = noAmount();
      noAmount();

      expect(await flagOf(capture)).toBe(false);
    });

    it.each([
      ['another text with the same merchant', {}, { text: 'different' }],
      ['no text on either, with the same merchant', { text: undefined }, { text: undefined }],
    ])('is false for %s', async (_, mine, other) => {
      const capture = noAmount(mine);
      noAmount(other);

      expect(await flagOf(capture)).toBe(false);
    });

    it('is not matched with expenses', async () => {
      const capture = noAmount();
      seedExpense();

      expect(await flagOf(capture)).toBe(false);
    });
  });

  describe('against expenses', () => {
    it.each([
      ['a list of the user', listIds.own],
      ['another list of the user', listIds.other],
    ])('is true for the same amount in %s', async (_, listId) => {
      const capture = seedCapture();
      seedExpense({ listId });

      expect(await flagOf(capture)).toBe(true);
    });

    it('is true in a list shared with the user', async () => {
      const capture = seedCapture({ userId: ids.member });
      seedExpense({ createdBy: ids.member });

      const res = await inbox(ids.member);

      expect(res.body[0]).toMatchObject({ _id: String(capture._id), possibleDuplicate: true });
    });

    it.each([
      ['another amount', { amount: 13 }],
      ['a date three days earlier', { date: new Date('2026-12-26T12:00:00.000Z') }],
      ['a date three days later', { date: new Date('2027-01-01T12:00:00.000Z') }],
      ['another creator in the same list', { createdBy: ids.member }],
      ['a list the user can no longer use', { listId: listIds.foreign }],
      ['a list that no longer exists', { listId: '64b0000000000000000000a9' }],
    ])('is false with %s', async (_, expense) => {
      const capture = seedCapture();
      seedExpense(expense);

      expect(await flagOf(capture)).toBe(false);
    });
  });

  describe('days apart', () => {
    /** A payment made at this UTC time, on the local day it falls on. */
    const paidAt = (iso) => {
      const time = new Date(iso);
      return { occurredAt: time, receivedAt: time, occurredOn: iso.slice(0, 10) };
    };

    // Calendar days count, not hours: 47 hours can be one day apart, 25 hours two.
    it.each([
      ['one day, 47 hours apart', '2026-12-28T00:30:00Z', '2026-12-29T23:30:00Z', true],
      ['two days, 25 hours apart', '2026-12-27T23:30:00Z', '2026-12-29T00:30:00Z', false],
    ])('flags captures by calendar day: %s', async (_, earlier, later, flagged) => {
      const first = seedCapture(paidAt(earlier));
      const second = seedCapture(paidAt(later));

      expect(await flagOf(first)).toBe(flagged);
      expect(await flagOf(second)).toBe(flagged);
    });

    it.each([
      ['2026-12-28', true],
      ['2026-12-30', true],
      ['2026-12-27', false],
      ['2026-12-31', false],
    ])('compares a capture of 29 December with an expense of %s: %s', async (day, flagged) => {
      const capture = seedCapture();
      seedExpense({ date: new Date(`${day}T12:00:00.000Z`) });

      expect(await flagOf(capture)).toBe(flagged);
    });
  });

  it('changes nothing', async () => {
    seedCapture();
    seedCapture();
    seedExpense();
    const before = expenses();

    await inbox();

    expect(expenses()).toEqual(before);
    expect((await inbox()).body).toHaveLength(2);
  });

  it('answers 500 when expenses cannot be read', async () => {
    seedCapture();
    Expense.fail();

    const res = await inbox();

    expect(res.status).toBe(500);
    expect(res.text).not.toContain('db down');
  });
});
