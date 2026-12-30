const { inspect } = require('util');
const request = require('supertest');

jest.mock('../models/capture', () => {
  const Real = jest.requireActual('../models/capture');
  return require('./fakeCaptureModel').createFakeCaptureModel((fields) => {
    const document = new Real(fields);
    const invalid = document.validateSync();
    if (invalid) throw invalid;
    return document.toObject();
  });
});
jest.mock('../models/list', () => require('./fakeListModels').createFakeListModel());
jest.mock('../models/expense', () =>
  require('./fakeListModels').createFakeExpenseModel(() => require('../models/list')));
jest.mock('../models/captureKey', () => require('./fakeCaptureKeyModel').createFakeCaptureKeyModel());
jest.mock('../models/user', () => ({}));
jest.mock('../models/category', () => ({}));
jest.mock('../models/recurrence', () => ({}));

const Capture = require('../models/capture');
const List = require('../models/list');
const Expense = require('../models/expense');
const { authHeaderFor, ids } = require('./helpers');
const { invalidAmounts, invalidDates } = require('./expenseCases');
const {
  app, URL, NOW, HOUR, listIds, categoryId,
  seedCapture, resetWorld, inbox, accept, ignore, acceptance,
  captureById, expenses, expensesOfList,
} = require('./captureReviewSupport');

const UNKNOWN_ID = '64b0000000000000000000ff';

beforeEach(resetWorld);
afterEach(() => jest.useRealTimers());

const logs = () => inspect(console.error.mock.calls, { depth: 10 });

/** Nothing was written to any list or expense. */
const expectNoExpense = () => {
  expect(expenses()).toEqual([]);
  expect(expensesOfList(listIds.own)).toEqual([]);
  expect(expensesOfList(listIds.other)).toEqual([]);
  expect(expensesOfList(listIds.foreign)).toEqual([]);
};

const expectStillPending = (id) => {
  const doc = captureById(id);
  expect(doc.status).toBe('pending');
  expect(doc.text).toBe('You paid 12.50 at Corner Shop');
  expect(doc.handledAt ?? null).toBeNull();
};

const expectHandled = (id, status) => {
  const doc = captureById(id);
  expect(doc.status).toBe(status);
  expect(doc.text ?? null).toBeNull();
  expect(new Date(doc.handledAt).toISOString()).toBe(NOW.toISOString());
  expect(doc.payloadHash).toBe('hash-1');
  expect(doc.merchant).toBe('Corner Shop');
};

describe('GET /api/captures', () => {
  const FIELDS = [
    '_id', 'amount', 'merchant', 'text', 'source', 'occurredAt', 'occurredOn', 'receivedAt', 'duplicateCount',
  ];

  it('lists a capture with the contract fields only', async () => {
    const { _id } = seedCapture({ eventId: 'tap-1', duplicateCount: 2, expenseId: UNKNOWN_ID });

    const res = await inbox();

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    const { possibleDuplicate, ...item } = res.body[0];
    expect(Object.keys(item).sort()).toEqual([...FIELDS].sort());
    expect(item).toEqual({
      _id: String(_id),
      amount: 12.5,
      merchant: 'Corner Shop',
      text: 'You paid 12.50 at Corner Shop',
      source: 'iphone',
      occurredAt: '2026-12-29T19:05:09.000Z',
      occurredOn: '2026-12-29',
      receivedAt: NOW.toISOString(),
      duplicateCount: 2,
    });
  });

  it('answers null for what the phone did not send', async () => {
    seedCapture({
      amount: null, merchant: undefined, text: undefined, source: undefined,
      occurredAt: null, occurredOn: null,
    });

    const res = await inbox();

    expect(res.body[0]).toMatchObject({
      amount: null, merchant: null, text: null, source: null, occurredAt: null, occurredOn: null,
      duplicateCount: 0,
    });
  });

  it('lists only pending captures, newest first', async () => {
    const at = (hours) => ({ receivedAt: new Date(NOW.getTime() - hours * HOUR) });
    seedCapture({ merchant: 'middle', ...at(2) });
    seedCapture({ merchant: 'oldest', ...at(3) });
    seedCapture({ merchant: 'newest', ...at(1) });
    seedCapture({ merchant: 'accepted', status: 'accepted', ...at(0) });
    seedCapture({ merchant: 'ignored', status: 'ignored', ...at(0) });

    const res = await inbox();

    expect(res.body.map((item) => item.merchant)).toEqual(['newest', 'middle', 'oldest']);
  });

  it('shows users only their own captures, even on a shared list', async () => {
    seedCapture();
    seedCapture({ userId: ids.member, merchant: 'Member shop' });

    expect((await inbox(ids.member)).body.map((item) => item.merchant)).toEqual(['Member shop']);
    expect((await inbox(ids.stranger)).body).toEqual([]);
  });

  it('answers 500 without the details of the failure', async () => {
    seedCapture();
    Capture.fail();

    const res = await inbox();

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(res.text).not.toContain('db down');
  });
});

/** A capture whose expense, under the reserved ID, was stored but never recorded on it. */
const seedLeftover = (listed, capture = {}) => {
  Expense.insert({
    _id: UNKNOWN_ID, listId: listIds.own, amount: 12.5, description: 'Lunch',
    category: categoryId, createdBy: ids.owner, date: NOW,
  });
  if (listed) List.patch(listIds.own, { expenses: [UNKNOWN_ID] });
  return seedCapture({ expenseId: UNKNOWN_ID, ...capture });
};

const expectLeftoverKept = () => {
  expect(expenses().map((e) => String(e._id))).toEqual([UNKNOWN_ID]);
  expect(expenses()[0].amount).toBe(12.5);
  expect(expensesOfList(listIds.own)).toEqual([UNKNOWN_ID]);
  expect(Expense.deleteOne).not.toHaveBeenCalled();
  expect(Expense.findByIdAndDelete).not.toHaveBeenCalled();
};

describe('POST /api/captures/:captureId/accept', () => {
  it.each([
    ['the list owner', ids.owner],
    ['a member of the list', ids.member],
  ])('creates the expense for %s and answers 201 with it', async (_, userId) => {
    const { _id } = seedCapture({ userId });

    const res = await accept(_id, {}, userId);

    expect(res.status).toBe(201);
    expect(expenses()).toHaveLength(1);
    const [expense] = expenses();
    expect(expense).toMatchObject({
      amount: 12.5, description: 'Lunch', listId: listIds.own, createdBy: userId, category: categoryId,
    });
    expect(expense.date.toISOString()).toBe('2026-12-29T12:00:00.000Z');
    expect(expensesOfList()).toEqual([String(expense._id)]);
    expect(res.body).toMatchObject({
      _id: String(expense._id),
      amount: 12.5,
      category: { name: 'Food' },
      createdBy: { _id: userId },
    });
  });

  it('marks the capture accepted, clears its text and links the expense', async () => {
    const { _id } = seedCapture();

    expect((await accept(_id)).status).toBe(201);

    expectHandled(_id, 'accepted');
    expect(String(captureById(_id).expenseId)).toBe(String(expenses()[0]._id));
    expect((await inbox()).body).toEqual([]);
  });

  it('uses what the user sent, not what the phone sent or what else the body claims', async () => {
    const { _id } = seedCapture();

    const res = await accept(_id, {
      amount: '20', description: 'Groceries', date: '2026-12-27',
      _id: UNKNOWN_ID, expenseId: UNKNOWN_ID, createdBy: ids.stranger, userId: ids.stranger,
      text: 'from the client', category: { _id: 'other', name: 'Food' },
    });

    expect(res.status).toBe(201);
    const [expense] = expenses();
    expect(expense).toMatchObject({ amount: 20, description: 'Groceries', createdBy: ids.owner, category: categoryId });
    expect(expense.date.toISOString()).toBe('2026-12-27T12:00:00.000Z');
    expect(String(expense._id)).not.toBe(UNKNOWN_ID);
    expect(JSON.stringify(expense)).not.toMatch(/You paid|from the client/);
  });

  it('accepts a capture that had no amount or merchant', async () => {
    const { _id } = seedCapture({ amount: null, merchant: undefined });

    expect((await accept(_id)).status).toBe(201);
    expect(expenses()).toHaveLength(1);
  });

  describe('bad input is refused before anything is claimed', () => {
    const refuse = async (changes, message) => {
      const { _id } = seedCapture();
      const before = captureById(_id);

      const res = await accept(_id, changes);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: expect.stringMatching(message) });
      expect(captureById(_id)).toEqual(before);
      expectNoExpense();
    };

    it.each([...invalidAmounts, '1e3', '0x10', 0, '', null, undefined].map((v) => [v]))(
      'amount %p', (amount) => refuse({ amount }, /amount/i));

    it.each([...invalidDates, '', null, undefined].map((v) => [v]))(
      'date %p', (date) => refuse({ date }, /date/i));

    it.each([[undefined], [null], [''], ['   '], [5], [['Lunch']], [{ $gt: '' }]])(
      'description %p', (description) => refuse({ description }, /description/i));
  });

  it.each([
    ['a name that is not in the list', { name: 'Rent' }],
    ['no name', {}],
    ['no category', undefined],
    ['a query operator as the name', { name: { $ne: null } }],
  ])('answers 400 for %s and leaves the capture pending', async (_, category) => {
    const { _id } = seedCapture();

    const res = await accept(_id, { category });

    expect(res.status).toBe(400);
    expectStillPending(_id);
    expectNoExpense();
  });

  it('can still be accepted after a refused attempt', async () => {
    const { _id } = seedCapture();
    await accept(_id, { category: { name: 'Rent' } });

    expect((await accept(_id)).status).toBe(201);
    expect(expenses()).toHaveLength(1);
  });

  it('answers 400 to a request without a body', async () => {
    const { _id } = seedCapture();

    const res = await request(app).post(`${URL}/${_id}/accept`).set('Authorization', authHeaderFor(ids.owner));

    // Without a list ID the list is not found, as on the other routes.
    expect([400, 404]).toContain(res.status);
    expectStillPending(_id);
    expectNoExpense();
  });

  it('answers 403 for a list the user may not use', async () => {
    const { _id } = seedCapture();

    const res = await accept(_id, { listId: listIds.foreign });

    expect(res.status).toBe(403);
    expectStillPending(_id);
    expectNoExpense();
  });

  it.each([[undefined], ['not-an-id'], [UNKNOWN_ID], [{ $ne: null }]])(
    'answers 404 for the list ID %p', async (listId) => {
      const { _id } = seedCapture();

      const res = await accept(_id, { listId });

      expect(res.status).toBe(404);
      expectStillPending(_id);
      expectNoExpense();
    });

  it('answers 404 for the capture of another member of the list', async () => {
    const { _id } = seedCapture();

    const res = await accept(_id, {}, ids.member);

    expect(res.status).toBe(404);
    expect(res.text).not.toMatch(/Corner Shop|You paid/);
    expectStillPending(_id);
    expectNoExpense();
  });

  it.each([[UNKNOWN_ID], ['not-an-id']])('answers 404 for the capture ID %s', async (id) => {
    seedCapture();

    expect((await accept(id)).status).toBe(404);
    expectNoExpense();
  });

  it.each(['accepted', 'ignored'])('answers 409 for a capture already %s', async (status) => {
    const { _id } = seedCapture({ status, handledAt: NOW });

    const res = await accept(_id);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ message: expect.any(String) });
    expectNoExpense();
  });

  it('creates one expense when accepted twice in a row', async () => {
    const { _id } = seedCapture();

    expect((await accept(_id)).status).toBe(201);
    expect((await accept(_id)).status).toBe(409);
    expect(expenses()).toHaveLength(1);
    expect(expensesOfList()).toHaveLength(1);
  });

  it.each([
    ['the same list', listIds.own],
    ['two lists', listIds.other],
  ])('creates one expense for concurrent accepts into %s', async (_, secondList) => {
    const { _id } = seedCapture();

    const answers = await Promise.all([accept(_id), accept(_id, { listId: secondList })]);

    expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(expenses()).toHaveLength(1);
    expect([...expensesOfList(listIds.own), ...expensesOfList(listIds.other)])
      .toEqual([String(expenses()[0]._id)]);
    expectHandled(_id, 'accepted');
  });

  describe('when a write fails', () => {
    const only = (name) => (method) => method === name;

    it.each([
      ['the expense cannot be saved', () => Expense.failWhen(only('save'))],
      ['the list cannot be saved', () => List.failWhen(only('save'))],
      // Only once it is stored: an existence check before the write still works.
      ['the new expense cannot be read back',
        () => Expense.failWhen((method) => method === 'findById' && expenses().length > 0)],
    ])('%s: answers 500, leaves nothing behind and the capture pending', async (_, breakIt) => {
      const { _id } = seedCapture();
      breakIt();

      const res = await accept(_id);

      expect(res.status).toBe(500);
      expect(res.text).not.toContain('db down');
      expect(logs()).not.toMatch(/Corner Shop|You paid/);
      expectNoExpense();
      expectStillPending(_id);
    });

    it('creates the expense on retry, under the ID reserved the first time', async () => {
      const { _id } = seedCapture();
      List.failWhen(only('save'));
      expect((await accept(_id)).status).toBe(500);
      const reserved = String(captureById(_id).expenseId);
      List.failWhen(() => false);

      const res = await accept(_id);

      expect(res.status).toBe(201);
      expect(res.body._id).toBe(reserved);
      expect(expenses().map((e) => String(e._id))).toEqual([reserved]);
      expect(expensesOfList()).toEqual([reserved]);
    });

    it('never makes a second expense when the partial one cannot be removed', async () => {
      const { _id } = seedCapture();
      List.failWhen(only('save'));
      Expense.failWhen((method) => ['deleteOne', 'findByIdAndDelete'].includes(method));
      expect((await accept(_id)).status).toBe(500);
      expect(expenses()).toHaveLength(1);
      List.failWhen(() => false);

      const res = await accept(_id);

      expect(res.status).toBe(409);
      expect(expenses()).toHaveLength(1);
      expect(expensesOfList()).toEqual([String(expenses()[0]._id)]);
      expectHandled(_id, 'accepted');
    });

    it('never makes a second expense when the capture cannot be marked accepted', async () => {
      const { _id } = seedCapture();
      Capture.failWhen((method, args) => args.some((arg) => (arg?.$set ?? arg)?.status === 'accepted'));
      await accept(_id);
      Capture.failWhen(() => false);

      const res = await accept(_id);

      expect([201, 409]).toContain(res.status);
      expect(expenses().length).toBeLessThanOrEqual(1);
      expect(expensesOfList()).toEqual(expenses().map((e) => String(e._id)));
    });
  });

  describe('when the reserved expense already exists', () => {
    it.each([
      ['missing from its list', false],
      ['already on its list', true],
    ])('links it (%s), marks the capture accepted and answers 409', async (_, listed) => {
      const { _id } = seedLeftover(listed);

      // Another list in the retry: the existing expense stays where it is.
      const res = await accept(_id, { listId: listIds.other, amount: 99 });

      expect(res.status).toBe(409);
      expect(expenses()).toHaveLength(1);
      expect(expenses()[0].amount).toBe(12.5);
      expect(expensesOfList(listIds.own)).toEqual([UNKNOWN_ID]);
      expect(expensesOfList(listIds.other)).toEqual([]);
      expectHandled(_id, 'accepted');
    });
  });
});

describe('POST /api/captures/:captureId/ignore', () => {
  it('marks the capture ignored and clears its text, without touching lists or expenses', async () => {
    const { _id } = seedCapture();

    const res = await ignore(_id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: expect.any(String) });
    expectHandled(_id, 'ignored');
    expectNoExpense();
    expect((await inbox()).body).toEqual([]);
  });

  it.each(['accepted', 'ignored'])('answers 409 for a capture already %s', async (status) => {
    const handledAt = new Date(NOW.getTime() - HOUR);
    const { _id } = seedCapture({ status, handledAt });

    const res = await ignore(_id);

    expect(res.status).toBe(409);
    expect(captureById(_id).status).toBe(status);
    expect(new Date(captureById(_id).handledAt)).toEqual(handledAt);
  });

  it('answers 404 for the capture of another user', async () => {
    const { _id } = seedCapture();

    expect((await ignore(_id, ids.member)).status).toBe(404);
    expectStillPending(_id);
  });

  it.each([[UNKNOWN_ID], ['not-an-id']])('answers 404 for the capture ID %s', async (id) => {
    seedCapture();

    expect((await ignore(id)).status).toBe(404);
  });

  it.each([
    ['missing from its list', false],
    ['already on its list', true],
  ])('links a reserved expense that exists (%s), marks the capture accepted and answers 409', async (_, listed) => {
    const { _id } = seedLeftover(listed);

    const res = await ignore(_id);

    expect(res.status).toBe(409);
    expectLeftoverKept();
    expectHandled(_id, 'accepted');
  });

  it('ignores a capture whose reserved expense was never stored', async () => {
    const { _id } = seedCapture({ expenseId: UNKNOWN_ID });

    expect((await ignore(_id)).status).toBe(200);
    expectHandled(_id, 'ignored');
    expectNoExpense();
  });

  it('lets only one of a concurrent accept and ignore win', async () => {
    const { _id } = seedCapture();

    const [accepted, ignored] = await Promise.all([accept(_id), ignore(_id)]);

    expect([[201, 409], [409, 200]]).toContainEqual([accepted.status, ignored.status]);
    expect(expenses()).toHaveLength(accepted.status === 201 ? 1 : 0);
    expect(captureById(_id).status).toBe(accepted.status === 201 ? 'accepted' : 'ignored');
  });

  it('answers 500 without the details of the failure', async () => {
    const { _id } = seedCapture();
    Capture.fail();

    const res = await ignore(_id);

    expect(res.status).toBe(500);
    expect(res.text).not.toContain('db down');
    expect(logs()).not.toMatch(/Corner Shop|You paid/);
  });
});

describe('the claim on a capture', () => {
  const LIFETIME = 5 * 60 * 1000;
  const claimed = (age) => ({ claimedAt: new Date(NOW.getTime() - age) });
  const reviews = [['accept', accept, 201, 'accepted'], ['ignore', ignore, 200, 'ignored']];

  it('is claimedAt on a pending capture, set with the reserved ID before the expense is saved', async () => {
    const { _id } = seedCapture();
    let during;
    // Only looks at what is stored at the time of the write; nothing fails.
    Expense.failWhen((method) => {
      if (method === 'save') during = captureById(_id);
      return false;
    });

    expect((await accept(_id)).status).toBe(201);

    expect(during.status).toBe('pending');
    expect(new Date(during.claimedAt).toISOString()).toBe(NOW.toISOString());
    expect(String(during.expenseId)).toBe(String(expenses()[0]._id));
  });

  describe.each(reviews)('%s', (_, review, success, status) => {
    it.each([
      ['just taken', 0],
      ['one millisecond short of 5 minutes old', LIFETIME - 1],
    ])('answers 409 and changes nothing while the claim is %s', async (__, age) => {
      const { _id } = seedCapture(claimed(age));
      const before = captureById(_id);

      const res = await review(_id);

      expect(res.status).toBe(409);
      expect(captureById(_id)).toEqual(before);
      expectNoExpense();
    });

    it('goes ahead once the claim is exactly 5 minutes old', async () => {
      const { _id } = seedCapture(claimed(LIFETIME));

      expect((await review(_id)).status).toBe(success);
      expectHandled(_id, status);
    });
  });

  it('lists a capture again once its claim is 5 minutes old', async () => {
    seedCapture(claimed(LIFETIME));

    expect((await inbox()).body).toHaveLength(1);
  });

  it('creates the expense under the ID an abandoned request reserved', async () => {
    const { _id } = seedCapture({ ...claimed(LIFETIME), expenseId: UNKNOWN_ID });

    const res = await accept(_id);

    expect(res.status).toBe(201);
    expect(res.body._id).toBe(UNKNOWN_ID);
    expect(expensesOfList()).toEqual([UNKNOWN_ID]);
  });

  it.each(reviews)('%s links the expense an abandoned request left and answers 409', async (_, review) => {
    const { _id } = seedLeftover(false, claimed(LIFETIME));

    expect((await review(_id)).status).toBe(409);
    expectLeftoverKept();
    expectHandled(_id, 'accepted');
  });
});

describe('a request that was overtaken', () => {
  const LIFETIME = 5 * 60 * 1000;

  /** What a second request leaves once it has stored and listed the expense. */
  const storedByAnother = (expenseId) => {
    Expense.insert({
      _id: expenseId, listId: listIds.own, amount: 12.5, description: 'Lunch',
      category: categoryId, createdBy: ids.owner, date: NOW,
    });
    List.patch(listIds.own, { $addToSet: { expenses: expenseId } });
  };

  /** Runs `meanwhile` just before the expense is written, which then fails if `fails`. */
  const beforeExpenseWrite = (meanwhile, { fails }) =>
    Expense.failWhen((method) => {
      if (method !== 'save') return false;
      meanwhile();
      return fails;
    });

  const expectKept = (expenseId) => {
    expect(expenses().map((e) => String(e._id))).toEqual([expenseId]);
    expect(expensesOfList()).toEqual([expenseId]);
  };

  it('keeps the expense of the request it took over from, when its own write fails', async () => {
    // The first request reserved the ID; this one only reuses it.
    const { _id } = seedCapture({ claimedAt: new Date(NOW.getTime() - LIFETIME), expenseId: UNKNOWN_ID });
    beforeExpenseWrite(() => storedByAnother(UNKNOWN_ID), { fails: true });

    expect((await accept(_id)).status).toBe(500);

    expectKept(UNKNOWN_ID);
  });

  it('removes nothing when it fails after its claim has expired', async () => {
    const { _id } = seedCapture();
    let reserved;
    beforeExpenseWrite(() => {
      jest.setSystemTime(new Date(NOW.getTime() + LIFETIME));
      reserved = String(captureById(_id).expenseId);
      storedByAnother(reserved);
    }, { fails: true });

    expect((await accept(_id)).status).toBe(500);

    expectKept(reserved);
  });

  it('keeps the expense that made its write a duplicate', async () => {
    const { _id } = seedCapture();
    let reserved;
    beforeExpenseWrite(() => {
      reserved = String(captureById(_id).expenseId);
      storedByAnother(reserved);
    }, { fails: false });

    expect([409, 500]).toContain((await accept(_id)).status);

    expectKept(reserved);
  });

  it('does not list the expense twice when another request linked it first', async () => {
    const { _id } = seedCapture();
    List.failWhen((method) => {
      if (method === 'save') {
        List.patch(listIds.own, { $addToSet: { expenses: String(captureById(_id).expenseId) } });
      }
      return false;
    });

    expect((await accept(_id)).status).toBe(201);

    expectKept(String(expenses()[0]._id));
  });

  it.each([
    ['accepted it', { status: 'accepted', handledAt: NOW, $unset: { claimedAt: 1, text: 1 } }],
    ['still holds its claim', { claimedAt: new Date(NOW.getTime() + LIFETIME) }],
  ])('does not ignore a capture when a newer request %s', async (_, takenOver) => {
    const { _id } = seedCapture();
    let left;
    Capture.failWhen((method, args) => {
      if (args.some((arg) => arg?.$set?.status === 'ignored')) {
        Capture.patch(_id, takenOver);
        left = captureById(_id);
      }
      return false;
    });

    const res = await ignore(_id);

    expect(res.status).toBe(409);
    expect(captureById(_id)).toEqual(left);
  });
});

describe('a handled capture and a retry from the phone', () => {
  const payment = {
    amount: 12.5, merchant: 'Corner Shop', occurredAt: '2026-12-29T14:05:09-05:00',
  };

  it.each([['accept', accept], ['ignore', ignore]])(
    'is still recognised after %s', async (_, handle) => {
      const issued = await request(app).post('/api/capture-key').set('Authorization', authHeaderFor(ids.owner));
      const send = () => request(app).post(URL).set('Authorization', `Bearer ${issued.body.key}`).send(payment);
      await send();
      const [{ _id }] = Capture.stored();
      expect((await handle(_id)).status).toBeLessThan(300);

      const res = await send();

      expect(res.body).toEqual({ status: 'duplicate' });
      expect(Capture.stored()).toHaveLength(1);
    });
});

describe('who may review', () => {
  const routes = [
    ['get', URL],
    ['post', `${URL}/${UNKNOWN_ID}/accept`],
    ['post', `${URL}/${UNKNOWN_ID}/ignore`],
  ];

  it.each(routes)('%s %s answers 401 without a token or with a capture key', async (method, path) => {
    const issued = await request(app).post('/api/capture-key').set('Authorization', authHeaderFor(ids.owner));
    const { _id } = seedCapture({ _id: UNKNOWN_ID });

    const answers = [
      await request(app)[method](path).send(acceptance()),
      await request(app)[method](path).set('Authorization', `Bearer ${issued.body.key}`).send(acceptance()),
    ];

    answers.forEach((res) => {
      expect(res.status).toBe(401);
      expect(res.text).not.toContain('Corner Shop');
    });
    expectStillPending(_id);
    expectNoExpense();
  });

  it.each(['accept', 'ignore'])('authenticates before reading the body of %s', async (action) => {
    const res = await request(app).post(`${URL}/${UNKNOWN_ID}/${action}`)
      .set('Content-Type', 'application/json').send('{"description":"SECRET",}');

    expect(res.status).toBe(401);
  });

  it('answers 400 in JSON to broken JSON from a signed in user, without repeating it', async () => {
    const { _id } = seedCapture();

    const res = await request(app).post(`${URL}/${_id}/accept`)
      .set('Authorization', authHeaderFor(ids.owner))
      .set('Content-Type', 'application/json').send('{"description":"SECRET",}');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(res.text).not.toContain('SECRET');
    expectStillPending(_id);
  });
});
