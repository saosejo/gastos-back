const request = require('supertest');

jest.mock('../models/list', () => ({}));
jest.mock('../models/expense', () => ({}));
jest.mock('../models/category', () => ({}));
jest.mock('../models/recurrence', () => ({}));

// The real User model is used on purpose, so its JSON output is what is tested.
const User = require('../models/user');
const jwt = require('jsonwebtoken');
const { createApp } = require('../app');
const { signInWithGoogle, GoogleAuthError } = require('../service/googleAuth');
const { ids } = require('./helpers');

const app = createApp();
const callback = (body = { code: 'auth-code', redirect_uri: 'http://localhost:5173/auth/callback' }) =>
  request(app).post('/api/list/auth/google/callback').send(body);

const jsonResponse = (data) => Promise.resolve({ json: () => Promise.resolve(data) });

/** Makes the two Google calls (token, then user info) return the given data. */
const mockGoogle = ({ token = { access_token: 'google-token' }, profile = { email: 'g@example.com', verified_email: true } } = {}) =>
  jest.spyOn(global, 'fetch').mockImplementation((url) =>
    jsonResponse(String(url).includes('oauth2.googleapis.com') ? token : profile)
  );

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  process.env.GOOGLE_CLIENT_ID = 'client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
});

describe('POST /api/list/auth/google/callback', () => {
  it('signs in a first-time Google user by creating the account', async () => {
    mockGoogle();
    jest.spyOn(User, 'findOne').mockResolvedValue(null);
    const save = jest.spyOn(User.prototype, 'save').mockResolvedValue(undefined);

    const res = await callback();

    expect(res.status).toBe(200);
    expect(save).toHaveBeenCalledTimes(1);
    expect(res.body.user.email).toBe('g@example.com');
    const { userId } = jwt.verify(res.body.token, process.env.JWT_SECRET);
    expect(userId).toBe(res.body.user._id);
  });

  it('signs in an existing user without creating another account', async () => {
    mockGoogle();
    jest.spyOn(User, 'findOne').mockResolvedValue(new User({ _id: ids.owner, email: 'g@example.com' }));
    const save = jest.spyOn(User.prototype, 'save');

    const res = await callback();

    expect(res.status).toBe(200);
    expect(res.body.user._id).toBe(ids.owner);
    expect(save).not.toHaveBeenCalled();
  });

  it('never returns a password hash for an account that has one', async () => {
    mockGoogle();
    jest.spyOn(User, 'findOne').mockResolvedValue(new User({ email: 'g@example.com', password: '$2a$10$hash' }));

    const res = await callback();

    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('$2a$');
  });

  it('sends the code and the client credentials to Google', async () => {
    const fetchMock = mockGoogle();
    jest.spyOn(User, 'findOne').mockResolvedValue(new User({ email: 'g@example.com' }));

    await callback();

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    const sent = options.body;
    expect(sent.get('code')).toBe('auth-code');
    expect(sent.get('redirect_uri')).toBe('http://localhost:5173/auth/callback');
    expect(sent.get('client_id')).toBe('client-id');
    expect(sent.get('grant_type')).toBe('authorization_code');
  });

  it('refuses an email Google has not verified, so it cannot take over an existing account', async () => {
    mockGoogle({ profile: { email: 'victim@example.com', verified_email: false } });
    const findOne = jest.spyOn(User, 'findOne');

    const res = await callback();

    expect(res.status).toBe(400);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('answers 400 when Google rejects the code', async () => {
    mockGoogle({ token: { error: 'invalid_grant' } });
    const res = await callback();
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Failed to get access token from Google');
  });

  it.each([
    ['no body', {}],
    ['a code that is not text', { code: { $ne: null }, redirect_uri: 'http://localhost:5173/auth/callback' }],
    ['no redirect URI', { code: 'auth-code' }],
  ])('answers 400 for %s without calling Google', async (_label, body) => {
    const fetchMock = jest.spyOn(global, 'fetch');
    expect((await callback(body)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 500 instead of crashing when Google cannot be reached', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('network down'));
    const res = await callback();
    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Server error');
  });

  it('answers 500 when the database fails', async () => {
    mockGoogle();
    jest.spyOn(User, 'findOne').mockRejectedValue(new Error('db down'));
    expect((await callback()).status).toBe(500);
  });
});

describe('signInWithGoogle', () => {
  it('rejects a profile without an email', async () => {
    const httpFetch = jest.fn()
      .mockReturnValueOnce(jsonResponse({ access_token: 't' }))
      .mockReturnValueOnce(jsonResponse({ verified_email: true }));

    await expect(signInWithGoogle('code', 'uri', { httpFetch })).rejects.toBeInstanceOf(GoogleAuthError);
  });
});
