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
jest.mock('../models/captureKey', () => require('./fakeCaptureKeyModel').createFakeCaptureKeyModel());
jest.mock('../models/user', () => ({ findById: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/list', () => ({
  find: jest.fn(), findById: jest.fn(), findByIdAndUpdate: jest.fn(), updateOne: jest.fn(),
}));
jest.mock('../models/expense', () => ({ create: jest.fn(), find: jest.fn(), updateOne: jest.fn() }));
jest.mock('../models/category', () => ({ create: jest.fn(), find: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/recurrence', () => ({}));

const { createApp } = require('../app');
const { authHeaderFor, ids } = require('./helpers');

const app = createApp();
const URL = '/api/captures';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const START = new Date('2026-12-29T19:05:12.000Z');

/** Loaded on demand, so that each test reports its own failure while the model is missing. */
const Capture = () => require('../models/capture');
const CaptureKey = () => require('../models/captureKey');

/** A payment as a phone would send it: complete, with a timestamp to the second. */
const payment = (overrides = {}) => ({
  amount: 12.5,
  merchant: 'Corner Shop',
  text: 'You paid 12.50 at Corner Shop',
  occurredAt: '2026-12-29T14:05:09-05:00',
  source: 'iphone',
  ...overrides,
});

const issueKey = async (userId = ids.owner) => {
  const res = await request(app).post('/api/capture-key').set('Authorization', authHeaderFor(userId));
  expect(res.status).toBe(201);
  return res.body.key;
};

const send = (key, body) =>
  request(app).post(URL).set('Authorization', `Bearer ${key}`).send(body);

const stored = () => Capture().stored();

/** Sends a body that must be stored, and returns what was stored for it. */
const capture = async (body) => {
  const key = await issueKey();
  const res = await send(key, body);
  expect(res.status).toBe(201);
  expect(res.body).toEqual({ status: 'received' });
  return stored().at(-1);
};

const isoOrNull = (value) => (value == null ? null : new Date(value).toISOString());

/** Moves the clock. Only `Date` is faked, so requests run as usual. */
const at = (milliseconds) => jest.setSystemTime(new Date(START.getTime() + milliseconds));

const LOG_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'];
let logged;

beforeEach(() => {
  jest.useFakeTimers({
    now: START,
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  });
  logged = [];
  LOG_METHODS.forEach((method) => {
    jest.spyOn(console, method).mockImplementation((...args) => {
      logged.push(inspect(args, { depth: 10 }));
    });
  });
  try {
    CaptureKey().reset();
    Capture().reset();
  } catch {
    // The model does not exist yet; the test itself reports it.
  }
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('POST /api/captures', () => {
  it('stores a pending capture and answers only that it was received', async () => {
    const doc = await capture(payment({ eventId: 'tap-1' }));

    expect(stored()).toHaveLength(1);
    expect(String(doc.userId)).toBe(ids.owner);
    expect(doc).toMatchObject({
      amount: 12.5,
      merchant: 'Corner Shop',
      text: 'You paid 12.50 at Corner Shop',
      source: 'iphone',
      eventId: 'tap-1',
      occurredOn: '2026-12-29',
      status: 'pending',
      duplicateCount: 0,
    });
    expect(isoOrNull(doc.occurredAt)).toBe('2026-12-29T19:05:09.000Z');
    expect(isoOrNull(doc.receivedAt)).toBe(START.toISOString());
  });

  it.each([
    ['only an amount', { amount: 3 }],
    ['only a merchant', { merchant: 'Cafe' }],
    ['only text', { text: 'Payment made' }],
    ['text with an empty merchant and amount', { amount: '', merchant: '', text: 'Payment made' }],
    ['null beside an amount', { amount: 3, merchant: null, text: null, occurredAt: null, eventId: null, source: null }],
  ])('accepts a body with %s', async (_, body) => {
    await capture(body);

    expect(stored()).toHaveLength(1);
  });

  it('keeps nothing for an empty merchant and amount when there is text', async () => {
    const doc = await capture({ amount: '', merchant: '', text: 'Payment made' });

    expect(doc.amount ?? null).toBeNull();
    expect(doc.merchant || null).toBeNull();
    expect(doc.text).toBe('Payment made');
  });

  it('gives the capture to the owner of the key, whatever the request says', async () => {
    const key = await issueKey(ids.member);

    const res = await send(key, payment({
      userId: ids.owner, status: 'accepted', duplicateCount: 9,
      receivedAt: '2000-01-01T00:00:00Z', occurredOn: '2000-01-01', listId: ids.list,
    })).query({ userId: ids.owner });

    expect(res.status).toBe(201);
    const [doc] = stored();
    expect(String(doc.userId)).toBe(ids.member);
    expect(doc).toMatchObject({ status: 'pending', duplicateCount: 0, occurredOn: '2026-12-29' });
    expect(isoOrNull(doc.receivedAt)).toBe(START.toISOString());
    expect(doc.listId).toBeUndefined();
  });

  it('never touches a list, expense or category', async () => {
    await capture(payment({ listId: ids.list, category: { name: 'Food' } }));

    ['../models/list', '../models/expense', '../models/category'].forEach((path) => {
      Object.values(require(path)).forEach((method) => expect(method).not.toHaveBeenCalled());
    });
  });

  it('records when the key was last used', async () => {
    const key = await issueKey();
    at(HOUR);

    expect((await send(key, payment())).status).toBe(201);

    const [doc] = CaptureKey().stored();
    expect(isoOrNull(doc.lastUsedAt)).toBe(new Date(START.getTime() + HOUR).toISOString());
  });
});

describe('capture key authentication', () => {
  const refused = (res) => {
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(stored()).toEqual([]);
  };

  it.each([
    ['no Authorization header', undefined],
    ['an empty bearer value', 'Bearer '],
    ['an unknown key', `Bearer gck_${'A'.repeat(43)}`],
    ['a login token', authHeaderFor(ids.owner)],
  ])('answers 401 with %s', async (_, header) => {
    await issueKey();
    const pending = request(app).post(URL);
    if (header !== undefined) pending.set('Authorization', header);

    refused(await pending.send(payment()));
  });

  it('answers 401 for a revoked key', async () => {
    const key = await issueKey();
    await request(app).delete('/api/capture-key').set('Authorization', authHeaderFor(ids.owner));

    refused(await send(key, payment()));
  });

  it('answers 401 for a replaced key', async () => {
    const old = await issueKey();
    await issueKey();

    refused(await send(old, payment()));
  });

  it('answers 401 before looking at the body', async () => {
    refused(await send('gck_unknown', { merchant: { $gt: '' } }));
  });

  const sendBroken = (header) => {
    const pending = request(app).post(URL).set('Content-Type', 'application/json');
    if (header !== undefined) pending.set('Authorization', header);
    return pending.send('{"merchant":"SECRET-MERCHANT",}');
  };

  it.each([
    ['no Authorization header', undefined],
    ['a wrong key', `Bearer gck_${'A'.repeat(43)}`],
    ['a login token', authHeaderFor(ids.owner)],
  ])('answers 401, not 400, to broken JSON with %s', async (_, header) => {
    const res = await sendBroken(header);

    refused(res);
    expect(res.text).not.toContain('SECRET');
    expect(logged.join('\n')).not.toContain('SECRET');
  });

  it('answers 400 in JSON to broken JSON with a valid key, without repeating it', async () => {
    const key = await issueKey();

    const res = await sendBroken(`Bearer ${key}`);

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(res.text).not.toMatch(/SECRET|SyntaxError|node_modules/);
    expect(logged.join('\n')).not.toContain('SECRET');
    expect(stored()).toEqual([]);
  });

  const sendNotGzip = (header) =>
    request(app).post(URL)
      .set('Authorization', header)
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .send('{"merchant":"SECRET-MERCHANT"}');

  it('answers 400 in JSON to a body that is not the gzip it claims to be', async () => {
    const key = await issueKey();

    const res = await sendNotGzip(`Bearer ${key}`);

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(res.text).not.toMatch(/SECRET|incorrect header|node_modules/);
    expect(logged.join('\n')).not.toContain('SECRET');
    expect(stored()).toEqual([]);
  });

  it('answers 401 to such a body with a wrong key', async () => {
    refused(await sendNotGzip('Bearer gck_unknown'));
  });

  it('does not accept the key from the body or the URL', async () => {
    const key = await issueKey();

    refused(await request(app).post(URL).query({ key }).send(payment({ key, captureKey: key })));
  });
});

describe('bad input', () => {
  const refuse = async (pending) => {
    const res = await pending;
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(stored()).toEqual([]);
    return res;
  };

  it.each([
    ['nothing', {}],
    ['only fields that describe nothing', { source: 'iphone', eventId: 'x', occurredAt: '2026-12-29T14:05:09Z' }],
    ['only blank strings', { amount: '  ', merchant: '', text: '   ' }],
    ['only nulls', { amount: null, merchant: null, text: null }],
  ])('answers 400 for a body with %s', async (_, body) => {
    await refuse(send(await issueKey(), body));
  });

  const notStrings = [5, true, { $gt: '' }, ['a']];
  it.each(
    ['merchant', 'text', 'occurredAt', 'eventId', 'source']
      .flatMap((field) => notStrings.map((value) => [field, value])),
  )('answers 400 when %s is %j', async (field, value) => {
    await refuse(send(await issueKey(), payment({ [field]: value })));
  });

  it.each([[true], [{ $gt: 0 }], [[12]], [['12', '13']]])('answers 400 when amount is %j', async (value) => {
    await refuse(send(await issueKey(), payment({ amount: value })));
  });

  const limits = [['text', 1000], ['merchant', 200], ['source', 50], ['eventId', 200]];

  it.each(limits)('accepts %s of %i characters', async (field, length) => {
    const doc = await capture(payment({ [field]: 'x'.repeat(length) }));

    expect(doc[field]).toBe('x'.repeat(length));
  });

  it.each(limits)('answers 400 when %s is over %i characters', async (field, length) => {
    await refuse(send(await issueKey(), payment({ [field]: 'x'.repeat(length + 1) })));
  });

  it.each([
    ['plain text', 'text/plain', 'merchant=SECRET-PAYLOAD'],
    ['a form', 'application/x-www-form-urlencoded', 'merchant=SECRET-PAYLOAD'],
    ['a JSON string', 'application/json', '"SECRET-PAYLOAD"'],
    ['a JSON array', 'application/json', '[{"merchant":"SECRET-PAYLOAD"}]'],
    ['JSON null', 'application/json', 'null'],
  ])('answers 400 without echoing a body that is %s', async (_, type, body) => {
    const key = await issueKey();

    const res = await refuse(
      request(app).post(URL).set('Authorization', `Bearer ${key}`).set('Content-Type', type).send(body),
    );

    expect(res.text).not.toContain('SECRET');
    expect(logged.join('\n')).not.toContain('SECRET');
  });
});

describe('amount', () => {
  it.each([
    [12.5, 12.5],
    [7, 7],
    ['12.50', 12.5],
    ['12,50', 12.5],
    ['$12.50', 12.5],
    ['CA$12.50', 12.5],
    ['CA$ 12,50', 12.5],
    ['C$12.50', 12.5],
    ['CAD 12.50', 12.5],
    ['12.50 CAD', 12.5],
    ['12,50\u00a0$', 12.5],
    ['12,50\u202f$', 12.5],
    [' $ 0.99 ', 0.99],
  ])('reads %j as %d', async (amount, expected) => {
    const doc = await capture(payment({ amount }));

    expect(doc.amount).toBe(expected);
  });

  // A US dollar amount is read without converting it, so the text keeps what was sent.
  it.each([
    ['US$50.55', 50.55],
    ['US$ 12,50', 12.5],
    ['US$\u00a012.50', 12.5],
    ['USD 12.50', 12.5],
    ['12.50 USD', 12.5],
  ])('reads %j as %d and keeps the raw value in the text', async (amount, expected) => {
    const doc = await capture(payment({ amount, text: 'Apple Pay payment' }));

    expect(doc.amount).toBe(expected);
    expect(doc.text).toBe(`Apple Pay payment\nAmount: ${amount}`);
  });

  it('adds nothing to the text for a Canadian amount', async () => {
    const doc = await capture(payment({ amount: 'CA$12.50', text: 'Apple Pay payment' }));

    expect(doc.text).toBe('Apple Pay payment');
  });

  it.each([
    'abc', '12abc', '1.2.3', '1,2,3', '$', '0', '0,00', '-5', '-$5.00', '$-5', 'Infinity', 0, -12.5,
    // Another currency is never taken as Canadian.
    '12,50 €', '€\u00a012.50', '£0.99', '¥1200', 'EUR 12',
    // 1234 or 1.234: not guessed.
    '1,234', '1.234',
  ])('stores %j as no amount and keeps the raw value in the text', async (amount) => {
    const doc = await capture(payment({ amount, text: 'Original notice' }));

    expect(doc.amount ?? null).toBeNull();
    expect(doc.text).toContain('Original notice');
    expect(doc.text).toContain(String(amount));
    expect(doc.merchant).toBe('Corner Shop');
  });

  it('keeps an unreadable amount when it is all that was sent', async () => {
    const doc = await capture({ amount: 'twelve' });

    expect(doc.amount ?? null).toBeNull();
    expect(doc.text).toContain('twelve');
  });

  it('shortens the text, never the raw value, to stay within 1000 characters', async () => {
    const doc = await capture(payment({ amount: 'EUR 12', text: 'x'.repeat(1000) }));

    expect(doc.text).toHaveLength(1000);
    expect(doc.text.startsWith('xxx')).toBe(true);
    expect(doc.text).toContain('EUR 12');
  });

  // Matching must not take time that grows steeply with the length: a backtracking
  // pattern needs seconds for this value, and holds up every other request.
  it('reads a long padded amount quickly and stores the capture', async () => {
    const padding = ' '.repeat(1500);
    const key = await issueKey();
    const started = performance.now();

    const res = await send(key, payment({ amount: `${padding}1${padding}x` }));

    expect(performance.now() - started).toBeLessThan(500);
    expect(res.status).toBe(201);
    expect(stored()[0].amount ?? null).toBeNull();
    expect(stored()[0].text.length).toBeLessThanOrEqual(1000);
  }, 30000);

  it('does not read a value far longer than an amount, and keeps it in the text', async () => {
    const amount = '9'.repeat(60);

    const doc = await capture(payment({ amount, text: 'Original notice' }));

    expect(doc.amount ?? null).toBeNull();
    expect(doc.text).toContain('Original notice');
    expect(doc.text).toContain(amount);
  });

  it('does not store a number too large to be an amount', async () => {
    const key = await issueKey();

    const res = await request(app).post(URL)
      .set('Authorization', `Bearer ${key}`)
      .set('Content-Type', 'application/json')
      .send('{"amount":1e400,"merchant":"Corner Shop"}');

    expect(res.status).toBe(201);
    expect(stored()[0].amount ?? null).toBeNull();
  });

  // Thousands separators are not specified: reading them or not are both fine,
  // a wrong number is not.
  it.each([['1.234,56'], ['1,234.56'], ['1 234,56']])('never misreads %j', async (amount) => {
    const doc = await capture(payment({ amount, text: 'Original notice' }));

    expect([null, 1234.56]).toContain(doc.amount ?? null);
    if (doc.amount == null) expect(doc.text).toContain(amount);
  });
});

describe('occurredAt and occurredOn', () => {
  it.each([
    ['2026-12-29T23:30:00-05:00', '2026-12-30T04:30:00.000Z', '2026-12-29'],
    ['2026-12-30T00:30:00+13:00', '2026-12-29T11:30:00.000Z', '2026-12-30'],
    ['2026-12-29T14:05:09.123+01:00', '2026-12-29T13:05:09.123Z', '2026-12-29'],
    ['2026-12-29T14:05+01:00', '2026-12-29T13:05:00.000Z', '2026-12-29'],
    ['2026-12-29T23:30:00-04:00', '2026-12-30T03:30:00.000Z', '2026-12-29'],
    ['2026-12-29T23:30:00-0400', '2026-12-30T03:30:00.000Z', '2026-12-29'],
    ['2026-12-30T00:30:00+0530', '2026-12-29T19:00:00.000Z', '2026-12-30'],
  ])('takes the local day from %s', async (occurredAt, instant, day) => {
    const doc = await capture(payment({ occurredAt }));

    expect(isoOrNull(doc.occurredAt)).toBe(instant);
    expect(doc.occurredOn).toBe(day);
  });

  it('has no local day for a time in UTC', async () => {
    const doc = await capture(payment({ occurredAt: '2026-12-29T23:30:00Z' }));

    expect(isoOrNull(doc.occurredAt)).toBe('2026-12-29T23:30:00.000Z');
    expect(doc.occurredOn ?? null).toBeNull();
  });

  it.each(['2026-12-29T23:30:00', '2026-12-29'])('has no local day for %s, which has no offset', async (occurredAt) => {
    const doc = await capture(payment({ occurredAt }));

    expect(doc.occurredOn ?? null).toBeNull();
  });

  it.each([
    undefined, '', '   ', 'yesterday', '29/12/2026 14:05', '2026-13-01T10:00:00-05:00',
    '2026-02-30T10:00:00-05:00', '2026-12-29T25:00:00-05:00',
  ])('stores the capture with no time when occurredAt is %j', async (occurredAt) => {
    const doc = await capture(payment({ occurredAt }));

    expect(doc.occurredAt ?? null).toBeNull();
    expect(doc.occurredOn ?? null).toBeNull();
    expect(doc.amount).toBe(12.5);
  });
});

describe('retries of the same payment', () => {
  /** Sends the two bodies with one key and returns both responses. */
  const twice = async (first, second = first) => {
    const key = await issueKey();
    return [await send(key, first), await send(key, second)];
  };

  const expectDuplicate = ([first, second]) => {
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ status: 'duplicate' });
    expect(stored()).toHaveLength(1);
    expect(stored()[0].duplicateCount).toBe(1);
  };

  const expectBothStored = ([first, second]) => {
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.body).toEqual({ status: 'received' });
    expect(stored()).toHaveLength(2);
    expect(stored().map((doc) => doc.duplicateCount)).toEqual([0, 0]);
  };

  it('counts an identical payload on the original instead of storing it', async () => {
    const key = await issueKey();
    await send(key, payment({ eventId: 'tap-1' }));

    at(MINUTE);
    const second = await send(key, payment({ eventId: 'tap-1' }));
    at(2 * MINUTE);
    const third = await send(key, payment({ eventId: 'tap-1' }));

    expect([second.status, third.status]).toEqual([200, 200]);
    expect(third.body).toEqual({ status: 'duplicate' });
    expect(stored()).toHaveLength(1);
    const [doc] = stored();
    expect(doc.duplicateCount).toBe(2);
    expect(isoOrNull(doc.lastDuplicateAt)).toBe(new Date(START.getTime() + 2 * MINUTE).toISOString());
    expect(isoOrNull(doc.receivedAt)).toBe(START.toISOString());
  });

  it.each([
    ['no eventId', payment()],
    ['a time in UTC', payment({ occurredAt: '2026-12-29T14:05:09Z' })],
    ['milliseconds', payment({ occurredAt: '2026-12-29T14:05:09.250-05:00' })],
    ['an offset without a colon', payment({ occurredAt: '2026-12-29T14:05:09-0400' })],
    ['one second past midnight', payment({ occurredAt: '2026-12-29T00:00:01-05:00' })],
    ['a whole minute', payment({ occurredAt: '2026-12-29T14:05:00-05:00' })],
    ['only a merchant', { merchant: 'Cafe', occurredAt: '2026-12-29T14:05:09-05:00' }],
    ['an unreadable amount', payment({ amount: 'abc' })],
  ])('recognises a retry with %s', async (_, body) => {
    expectDuplicate(await twice(body));
  });

  it('does not depend on the order of the fields', async () => {
    const reversed = Object.fromEntries(Object.entries(payment()).reverse());

    expectDuplicate(await twice(payment(), reversed));
  });

  it.each(['', '   '])('treats an eventId of %j as absent', async (eventId) => {
    expectDuplicate(await twice(payment({ eventId }), payment()));
  });

  it.each([
    ['amount', { amount: 13 }],
    ['merchant', { merchant: 'Other Shop' }],
    ['missing merchant', { merchant: undefined }],
    ['text', { text: 'Another notice' }],
    ['occurredAt', { occurredAt: '2026-12-29T14:05:10-05:00' }],
    ['eventId', { eventId: 'tap-2' }],
    ['source', { source: 'android' }],
  ])('stores both when they differ in %s', async (_, difference) => {
    expectBothStored(await twice(payment({ eventId: 'tap-1' }), payment({ eventId: 'tap-1', ...difference })));
  });

  it.each([['12.50', '12,50'], ['12.50', 12.5]])(
    'compares values as received, so %j and %j are different payments',
    async (first, second) => {
      expectBothStored(await twice(payment({ amount: first }), payment({ amount: second })));
    },
  );

  it('stores both when two unreadable amounts differ', async () => {
    expectBothStored(await twice(payment({ amount: 'abc' }), payment({ amount: 'xyz' })));
  });

  it('stores every payment of a sender with a constant eventId', async () => {
    const key = await issueKey();

    for (const amount of [1, 2, 3]) {
      expect((await send(key, payment({ eventId: 'example-id', amount }))).status).toBe(201);
    }

    expect(stored().map((doc) => doc.amount)).toEqual([1, 2, 3]);
  });

  it.each([
    ['no time', undefined],
    ['an unreadable time', 'just now'],
    ['a date only', '2026-12-29'],
    ['minute precision', '2026-12-29T14:05-05:00'],
    ['hour precision', '2026-12-29T14-05:00'],
    ['local midnight', '2026-12-29T00:00:00-05:00'],
    ['midnight in UTC', '2026-12-29T00:00:00Z'],
    ['midnight with milliseconds', '2026-12-29T00:00:00.000-05:00'],
  ])('stores identical payloads with %s', async (_, occurredAt) => {
    expectBothStored(await twice(payment({ occurredAt, eventId: 'tap-1' })));
  });

  it("stores another user's identical payment", async () => {
    const mine = await issueKey(ids.owner);
    const theirs = await issueKey(ids.member);

    const responses = [await send(mine, payment()), await send(theirs, payment())];

    expect(responses.map((res) => res.status)).toEqual([201, 201]);
    expect(stored().map((doc) => [String(doc.userId), doc.duplicateCount]))
      .toEqual([[ids.owner, 0], [ids.member, 0]]);
  });

  it('still recognises a retry just under 10 minutes later', async () => {
    const key = await issueKey();
    await send(key, payment());

    at(10 * MINUTE - 1000);

    expect((await send(key, payment())).status).toBe(200);
    expect(stored()).toHaveLength(1);
  });

  it('stores an identical payload more than 10 minutes later', async () => {
    const key = await issueKey();
    await send(key, payment());

    at(10 * MINUTE + 1000);

    expect((await send(key, payment())).status).toBe(201);
    expect(stored()).toHaveLength(2);
  });

  it('measures the 10 minutes from the original, not from the last retry', async () => {
    const key = await issueKey();
    const statuses = [];

    for (const minute of [0, 6, 12, 13]) {
      at(minute * MINUTE);
      statuses.push((await send(key, payment())).status);
    }

    expect(statuses).toEqual([201, 200, 201, 200]);
    expect(stored().map((doc) => doc.duplicateCount)).toEqual([1, 1]);
  });
});

describe('caps', () => {
  /** Captures already stored, received `age` before now. */
  const existing = (count, { age = HOUR, status = 'pending', userId = ids.owner } = {}) =>
    Capture().seed(count, {
      userId, status, merchant: 'Earlier', receivedAt: new Date(START.getTime() - age),
    });

  const statusesFor = async (bodies) => {
    const key = await issueKey();
    const statuses = [];
    for (const body of bodies) statuses.push((await send(key, body)).status);
    return statuses;
  };

  const two = [payment({ amount: 1 }), payment({ amount: 2 })];

  it('stores 200 captures in 24 hours and then answers 429', async () => {
    existing(199);
    const key = await issueKey();

    expect((await send(key, two[0])).status).toBe(201);
    const res = await send(key, two[1]);

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(stored()).toHaveLength(200);
  });

  it('counts handled captures toward the daily cap', async () => {
    existing(100, { status: 'accepted' });
    existing(100, { status: 'ignored' });

    expect(await statusesFor([payment()])).toEqual([429]);
  });

  it('does not count captures older than 24 hours toward the daily cap', async () => {
    existing(200, { age: 24 * HOUR + MINUTE });

    expect(await statusesFor([payment()])).toEqual([201]);
  });

  it('counts a capture received almost 24 hours ago', async () => {
    existing(200, { age: 24 * HOUR - MINUTE });

    expect(await statusesFor([payment()])).toEqual([429]);
  });

  it('stores 500 pending captures and then answers 429', async () => {
    existing(499, { age: 48 * HOUR });

    expect(await statusesFor(two)).toEqual([201, 429]);
    expect(stored()).toHaveLength(500);
  });

  it('does not count handled captures toward the pending cap', async () => {
    existing(300, { age: 48 * HOUR, status: 'accepted' });
    existing(300, { age: 48 * HOUR, status: 'ignored' });

    expect(await statusesFor([payment()])).toEqual([201]);
  });

  it("does not count other users' captures", async () => {
    existing(600, { userId: ids.member });

    expect(await statusesFor([payment()])).toEqual([201]);
  });

  it('does not count retries toward the caps', async () => {
    existing(198);

    expect(await statusesFor([two[0], two[0], two[0], two[1], payment({ amount: 3 })]))
      .toEqual([201, 200, 200, 201, 429]);
  });

  it('still answers duplicate for a retry of the capture that filled the cap', async () => {
    existing(199);

    expect(await statusesFor([two[0], two[0]])).toEqual([201, 200]);
  });
});

describe('secrecy', () => {
  const secretPayment = payment({ merchant: 'SECRET-MERCHANT', text: 'SECRET-TEXT', amount: 'SECRET-AMOUNT' });

  const expectNothingLogged = (key) => {
    const output = logged.join('\n');
    expect(output).not.toContain('SECRET');
    expect(output).not.toContain(key);
    expect(output).not.toMatch(/gck_|[0-9a-f]{64}|Bearer|authorization/i);
  };

  it('logs no body, key or header for stored, repeated, refused and unauthorized requests', async () => {
    const key = await issueKey();

    const statuses = [
      await send(key, secretPayment),
      await send(key, secretPayment),
      await send(key, { ...secretPayment, merchant: { SECRET: 1 } }),
      await send(`${key}x`, secretPayment),
    ].map((res) => res.status);

    expect(statuses).toEqual([201, 200, 400, 401]);
    expectNothingLogged(key);
  });

  it.each([
    ['captures', Capture],
    ['capture keys', CaptureKey],
  ])('answers 500 and logs no data when the database of %s fails', async (_, model) => {
    const key = await issueKey();
    model().fail();

    const res = await send(key, secretPayment);

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(res.text).not.toMatch(/db down|SECRET|gck_|[0-9a-f]{64}/);
    expectNothingLogged(key);
  });
});
