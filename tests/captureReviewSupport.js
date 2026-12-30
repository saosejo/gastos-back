// What the capture review tests share: the stored world and the requests.
// Require it after mocking the models with the fakes.
const request = require('supertest');
const Capture = require('../models/capture');
const List = require('../models/list');
const Expense = require('../models/expense');
const { createApp } = require('../app');
const { authHeaderFor, ids } = require('./helpers');
const { categoryId } = require('./fakeListModels');

const app = createApp();
const URL = '/api/captures';
const NOW = new Date('2026-12-29T19:05:12.000Z');
const HOUR = 60 * 60 * 1000;

const listIds = {
  own: ids.list,
  other: '64b0000000000000000000a2',
  foreign: '64b0000000000000000000a3',
};

/** A pending capture of the owner, as intake would have stored it. */
const seedCapture = (overrides = {}) =>
  Capture.insert({
    userId: ids.owner,
    amount: 12.5,
    merchant: 'Corner Shop',
    text: 'You paid 12.50 at Corner Shop',
    source: 'iphone',
    occurredAt: new Date('2026-12-29T19:05:09.000Z'),
    occurredOn: '2026-12-29',
    receivedAt: NOW,
    payloadHash: 'hash-1',
    ...overrides,
  });

const seedList = (overrides = {}) =>
  List.insert({
    _id: listIds.own,
    createdBy: ids.owner,
    sharedWith: [ids.member],
    categories: [categoryId],
    expenses: [],
    ...overrides,
  });

/** Empties the store, fixes the clock and adds the three lists. */
function resetWorld() {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  });
  jest.spyOn(console, 'error').mockImplementation(() => {});
  [Capture, List, Expense].forEach((model) => {
    model.reset();
    Object.values(model).forEach((method) => method?.mockClear?.());
  });
  seedList();
  seedList({ _id: listIds.other, sharedWith: [] });
  seedList({ _id: listIds.foreign, createdBy: ids.stranger, sharedWith: [] });
}

const as = (pending, userId) => pending.set('Authorization', authHeaderFor(userId));

const inbox = (userId = ids.owner) => as(request(app).get(URL), userId);

const acceptance = (overrides = {}) => ({
  listId: listIds.own,
  category: { name: 'Food' },
  amount: 12.5,
  description: 'Lunch',
  date: '2026-12-29',
  ...overrides,
});

const accept = (captureId, changes = {}, userId = ids.owner) =>
  as(request(app).post(`${URL}/${captureId}/accept`), userId).send(acceptance(changes));

const ignore = (captureId, userId = ids.owner) =>
  as(request(app).post(`${URL}/${captureId}/ignore`), userId);

const captureById = (id) => Capture.stored().find((doc) => String(doc._id) === String(id));
const expenses = () => Expense.stored();
const expensesOfList = (listId = listIds.own) =>
  List.stored().find((list) => list._id === listId).expenses.map(String);

module.exports = {
  app, URL, NOW, HOUR, listIds, categoryId,
  seedCapture, seedList, resetWorld, inbox, accept, ignore, acceptance,
  captureById, expenses, expensesOfList,
};
