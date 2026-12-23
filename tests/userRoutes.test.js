const request = require('supertest');
const bcrypt = require('bcryptjs');

jest.mock('../models/list', () => ({}));
jest.mock('../models/expense', () => ({}));
jest.mock('../models/category', () => ({}));
jest.mock('../models/recurrence', () => ({}));

// The real User model is used on purpose, so its JSON output is what is tested.
const User = require('../models/user');
const { createApp } = require('../app');
const { authHeaderFor, ids } = require('./helpers');

const app = createApp();
const PASSWORD = 'correct-horse';
const login = (body) => request(app).post('/api/users/login').send(body);

const storedUser = (overrides = {}) =>
  new User({ _id: ids.owner, email: 'a@example.com', password: bcrypt.hashSync(PASSWORD, 4), ...overrides });

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/users/login', () => {
  it('rejects an unknown email', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(null);
    expect((await login({ email: 'x@example.com', password: PASSWORD })).status).toBe(400);
  });

  it('rejects a wrong password', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(storedUser());
    expect((await login({ email: 'a@example.com', password: 'nope' })).status).toBe(400);
  });

  it('returns a token for correct credentials', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(storedUser());
    const res = await login({ email: 'a@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
  });

  it('does not return the password hash', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(storedUser());
    const res = await login({ email: 'a@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).not.toHaveProperty('password');
    expect(JSON.stringify(res.body)).not.toContain('$2a$');
  });

  it('rejects an account without a password (created with Google) instead of crashing', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(storedUser({ password: undefined }));
    expect((await login({ email: 'a@example.com', password: PASSWORD })).status).toBe(400);
  });

  it('rejects query objects instead of passing them to the database', async () => {
    const findOne = jest.spyOn(User, 'findOne');
    const res = await login({ email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('rejects a missing body', async () => {
    expect((await login({})).status).toBe(400);
  });

  it('answers 500 when the database fails', async () => {
    jest.spyOn(User, 'findOne').mockRejectedValue(new Error('db down'));
    expect((await login({ email: 'a@example.com', password: PASSWORD })).status).toBe(500);
  });
});

describe('POST /api/users/register', () => {
  const register = (body) => request(app).post('/api/users/register').send(body);

  it('creates the user without returning the password hash', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(null);
    jest.spyOn(User.prototype, 'save').mockResolvedValue(undefined);

    const res = await register({ email: 'new@example.com', password: PASSWORD });

    expect(res.status).toBe(201);
    expect(res.body.user).not.toHaveProperty('password');
    expect(JSON.stringify(res.body)).not.toContain('$2a$');
  });

  it('never logs the password or its hash', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(null);
    jest.spyOn(User.prototype, 'save').mockResolvedValue(undefined);

    await register({ email: 'new@example.com', password: PASSWORD });

    const logged = JSON.stringify([...console.log.mock.calls, ...console.error.mock.calls]);
    expect(logged).not.toContain(PASSWORD);
    expect(logged).not.toContain('$2a$');
  });

  it('rejects an email that is already registered', async () => {
    jest.spyOn(User, 'findOne').mockResolvedValue(storedUser());
    expect((await register({ email: 'a@example.com', password: PASSWORD })).status).toBe(400);
  });

  it('rejects query objects and missing fields', async () => {
    const findOne = jest.spyOn(User, 'findOne');
    expect((await register({ email: { $ne: null }, password: PASSWORD })).status).toBe(400);
    expect((await register({ email: 'new@example.com' })).status).toBe(400);
    expect(findOne).not.toHaveBeenCalled();
  });
});

describe('GET /api/users/auth/me', () => {
  it('requires a token', async () => {
    expect((await request(app).get('/api/users/auth/me')).status).toBe(401);
  });

  it('returns the user without the password hash', async () => {
    jest.spyOn(User, 'findById').mockResolvedValue(storedUser());
    const res = await request(app).get('/api/users/auth/me').set('Authorization', authHeaderFor(ids.owner));
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('password');
  });
});
