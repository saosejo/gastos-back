const { inspect } = require('util');
const request = require('supertest');

jest.mock('../models/user', () => ({ findById: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/list', () => ({ findById: jest.fn() }));
jest.mock('../models/expense', () => ({}));
jest.mock('../models/category', () => ({}));
jest.mock('../models/recurrence', () => ({}));

const { createApp } = require('../app');

const app = createApp();
const BROKEN = '{"email":"a@example.com","password":"SECRET-PASSWORD",}';

let logged;

beforeEach(() => {
  logged = [];
  ['log', 'info', 'warn', 'error', 'debug', 'trace'].forEach((method) => {
    jest.spyOn(console, method).mockImplementation((...args) => {
      logged.push(inspect(args, { depth: 10 }));
    });
  });
});

afterEach(() => jest.restoreAllMocks());

describe('a request whose JSON is broken', () => {
  it.each([
    ['post', '/api/users/login'],
    ['post', '/api/users/register'],
    ['post', '/api/list/createList'],
    ['put', '/api/list/expenses/64b0000000000000000000e1'],
    ['post', '/api/capture-key'],
    ['post', '/no/such/route'],
  ])('to %s %s gets a 400 in JSON that does not repeat the body', async (method, path) => {
    const res = await request(app)[method](path).set('Content-Type', 'application/json').send(BROKEN);

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(res.text).not.toMatch(/SECRET|example\.com|SyntaxError|node_modules/);
    expect(logged.join('\n')).not.toMatch(/SECRET|example\.com/);
  });

  it.each(['SECRET', '{"a":', '"SECRET-STRING"'])('also for the body %s', async (body) => {
    const res = await request(app).post('/api/users/login')
      .set('Content-Type', 'application/json').send(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(res.text).not.toContain('SECRET');
  });
});

describe('a request whose body is not the gzip it claims to be', () => {
  it('gets a 400 in JSON', async () => {
    const res = await request(app).post('/api/users/login')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .send(BROKEN);

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ message: expect.any(String) });
    expect(res.text).not.toMatch(/SECRET|example\.com|incorrect header|node_modules/);
    expect(logged.join('\n')).not.toMatch(/SECRET|example\.com/);
  });
});

describe('other errors', () => {
  it('such as a malformed URL are not reported as an unreadable body', async () => {
    const res = await request(app).delete('/api/list/expenses/%E0%A4%A');

    expect(res.status).toBe(400);
    expect(res.text).not.toContain('request body');
  });

  it('are not reported as a bad request', async () => {
    const res = await request(app).get('/status').set('Origin', 'https://not-allowed.example.com');

    expect(res.status).not.toBe(400);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
