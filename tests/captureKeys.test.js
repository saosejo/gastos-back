const crypto = require('crypto');
const request = require('supertest');

jest.mock('../models/captureKey', () => require('./fakeCaptureKeyModel').createFakeCaptureKeyModel());
jest.mock('../models/user', () => ({ findById: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/list', () => ({ findById: jest.fn() }));
jest.mock('../models/expense', () => ({}));
jest.mock('../models/category', () => ({}));
jest.mock('../models/recurrence', () => ({}));

const { createApp } = require('../app');
const { authHeaderFor, ids } = require('./helpers');

const app = createApp();
const URL = '/api/capture-key';
const LONG_AGO = new Date('2020-01-01T00:00:00.000Z');

/** Loaded on demand, so that each test reports its own failure while the model is missing. */
const CaptureKey = () => require('../models/captureKey');

const as = (userId) => ({ Authorization: authHeaderFor(userId) });
const create = (userId = ids.owner) => request(app).post(URL).set(as(userId));
const status = (userId = ids.owner) => request(app).get(URL).set(as(userId));
const revoke = (userId = ids.owner) => request(app).delete(URL).set(as(userId));

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const storedFor = (userId) => CaptureKey().stored().filter((doc) => String(doc.userId) === userId);
const isUsable = (key) => CaptureKey().stored().some((doc) => doc.keyHash === sha256(key));

/** Creates a key and fails the test right away if that did not work. */
const issueKey = async (userId) => {
  const res = await create(userId);
  expect(res.status).toBe(201);
  return res.body.key;
};

const LOG_METHODS = ['log', 'info', 'warn', 'error', 'debug'];
let logged;

beforeEach(() => {
  logged = [];
  LOG_METHODS.forEach((method) => {
    jest.spyOn(console, method).mockImplementation((...args) => {
      logged.push(require('util').inspect(args, { depth: 10 }));
    });
  });
  try {
    CaptureKey().reset();
  } catch {
    // The model does not exist yet; the test itself reports it.
  }
});

afterEach(() => jest.restoreAllMocks());

describe('POST /api/capture-key', () => {
  it('returns a new key and when it was created', async () => {
    const res = await create();

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ key: expect.any(String), createdAt: expect.any(String) });
    expect(new Date(res.body.createdAt).toISOString()).toBe(res.body.createdAt);
    expect(Math.abs(Date.now() - Date.parse(res.body.createdAt))).toBeLessThan(5000);
  });

  it('gives the key a gck_ prefix and at least 32 random bytes', async () => {
    const key = await issueKey();

    // 32 bytes are at least 43 characters in base64url, the shortest usual encoding.
    expect(key).toMatch(/^gck_[A-Za-z0-9_-]{43,}$/);
  });

  it('never issues the same key twice', async () => {
    const keys = [await issueKey(), await issueKey(), await issueKey(ids.member)];

    expect(new Set(keys).size).toBe(3);
  });

  it('stores the SHA-256 hash of the key and not the key', async () => {
    const key = await issueKey();

    const [doc, ...others] = storedFor(ids.owner);
    expect(others).toEqual([]);
    expect(doc.keyHash).toBe(sha256(key));
    expect(JSON.stringify(doc)).not.toContain(key.slice('gck_'.length));
  });

  it('replaces the previous key, which can no longer be used', async () => {
    const first = await issueKey();
    CaptureKey().change(ids.owner, { createdAt: LONG_AGO, lastUsedAt: LONG_AGO });

    const second = await create();

    expect(second.status).toBe(201);
    expect(storedFor(ids.owner)).toHaveLength(1);
    expect(isUsable(first)).toBe(false);
    expect(isUsable(second.body.key)).toBe(true);
    expect(Date.parse(second.body.createdAt)).toBeGreaterThan(LONG_AGO.getTime());
    // The new key has its own date and has never been used.
    expect((await status()).body).toEqual({ exists: true, createdAt: second.body.createdAt });
  });

  it('leaves exactly one valid key after two simultaneous creates', async () => {
    const responses = await Promise.all([create(), create()]);

    const keys = responses.filter((res) => res.status === 201).map((res) => res.body.key);
    expect(keys.length).toBeGreaterThan(0);
    expect(storedFor(ids.owner)).toHaveLength(1);
    expect(keys.filter(isUsable)).toHaveLength(1);
  });

  it('creates the key for the token user, whatever the request says', async () => {
    const res = await create(ids.owner)
      .query({ userId: ids.member })
      .send({ userId: ids.member, key: 'gck_chosen_by_the_caller', keyHash: 'chosen' });

    expect(res.status).toBe(201);
    expect(res.body.key).not.toBe('gck_chosen_by_the_caller');
    expect(storedFor(ids.member)).toEqual([]);
    expect(storedFor(ids.owner).map((doc) => doc.keyHash)).toEqual([sha256(res.body.key)]);
  });

  it("leaves other users' keys alone", async () => {
    const theirs = await issueKey(ids.member);

    await issueKey(ids.owner);

    expect(isUsable(theirs)).toBe(true);
  });
});

describe('GET /api/capture-key', () => {
  it('says there is no key', async () => {
    const res = await status();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ exists: false });
  });

  it('reports when the key was created, without the key or its hash', async () => {
    const created = await create();

    const res = await status();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ exists: true, createdAt: created.body.createdAt });
    expect(res.text).not.toContain(created.body.key);
    expect(res.text).not.toContain(sha256(created.body.key));
  });

  it('reports when the key was last used', async () => {
    const created = await create();
    CaptureKey().change(ids.owner, { lastUsedAt: LONG_AGO });

    const res = await status();

    expect(res.body).toEqual({
      exists: true,
      createdAt: created.body.createdAt,
      lastUsedAt: LONG_AGO.toISOString(),
    });
  });

  it("does not report another user's key", async () => {
    await issueKey(ids.member);

    expect((await status(ids.owner)).body).toEqual({ exists: false });
  });
});

describe('DELETE /api/capture-key', () => {
  it('makes the key unusable', async () => {
    const key = await issueKey();

    const res = await revoke();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(isUsable(key)).toBe(false);
    expect((await status()).body).toEqual({ exists: false });
  });

  it('answers 200 when there is no key, also a second time', async () => {
    for (const res of [await revoke(), await revoke()]) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ message: expect.any(String) });
    }
  });

  it("revokes only the token user's key, whatever the request says", async () => {
    const theirs = await issueKey(ids.member);
    const mine = await issueKey(ids.owner);

    const res = await revoke(ids.owner).query({ userId: ids.member }).send({ userId: ids.member });

    expect(res.status).toBe(200);
    expect(isUsable(mine)).toBe(false);
    expect(isUsable(theirs)).toBe(true);
  });
});

describe('capture key routes without a valid login token', () => {
  it.each(['post', 'get', 'delete'])('%s answers 401 and changes nothing', async (method) => {
    const key = await issueKey();

    const missing = await request(app)[method](URL);
    const invalid = await request(app)[method](URL).set('Authorization', 'Bearer not-a-token');

    expect(missing.status).toBe(401);
    expect(invalid.status).toBe(401);
    expect(storedFor(ids.owner).map((doc) => doc.keyHash)).toEqual([sha256(key)]);
  });
});

describe('a capture key used as a login token', () => {
  const list = `/api/list/lists/${ids.list}`;
  const loginRoutes = [
    ['get', '/api/users/auth/me'],
    ['post', '/api/list/createList'],
    ['get', `/api/list/getlists/${ids.owner}`],
    ['post', `${list}/share`],
    ['post', '/api/list/expenses'],
    ['get', `/api/list/expenses/${ids.list}`],
    ['delete', `/api/list/expenses/${ids.expense}`],
    ['put', `/api/list/expenses/${ids.expense}`],
    ['post', `${list}/categories`],
    ['delete', `${list}/categories/c1`],
    ['delete', list],
    ['put', `${list}/categories/c1`],
    ['post', URL],
    ['get', URL],
    ['delete', URL],
  ];

  it.each(loginRoutes)('is refused by %s %s', async (method, path) => {
    const key = await issueKey();

    const bearer = await request(app)[method](path).set('Authorization', `Bearer ${key}`);
    const bare = await request(app)[method](path).set('Authorization', key);

    expect(bearer.status).toBe(401);
    expect(bare.status).toBe(401);
    expect(isUsable(key)).toBe(true);
  });
});

describe('secrecy of the key', () => {
  it('never logs the key or its hash', async () => {
    const key = await issueKey();
    await status();
    await request(app).get('/api/users/auth/me').set('Authorization', `Bearer ${key}`);
    await revoke();

    const output = logged.join('\n');
    expect(output).not.toContain(key);
    expect(output).not.toContain(sha256(key));
  });

  it.each([
    ['creating', create],
    ['reading', status],
    ['revoking', revoke],
  ])('answers 500 when the database fails while %s', async (_, send) => {
    CaptureKey().fail();

    const res = await send();

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: expect.any(String) });
    // Neither the database error nor any credential reaches the client.
    expect(res.text).not.toMatch(/db down|gck_|[0-9a-f]{64}/);
  });

  it('does not log the hash when saving a key fails', async () => {
    CaptureKey().fail();

    expect((await create()).status).toBe(500);

    // The failed query holds the new hash, so the error must not be logged whole.
    expect(logged.join('\n')).not.toMatch(/gck_|[0-9a-f]{64}/);
  });
});
