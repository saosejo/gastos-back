const request = require('supertest');
const { createApp } = require('../app');

const preflight = (app, origin) =>
  request(app)
    .options('/api/users/login')
    .set('Origin', origin)
    .set('Access-Control-Request-Method', 'POST');

const allowed = async (app, origin) =>
  (await preflight(app, origin)).headers['access-control-allow-origin'] === origin;

describe('CORS origins', () => {
  const qa = 'https://qa.example.com';

  afterEach(() => delete process.env.ALLOWED_ORIGINS);

  it('allows the built-in origins', async () => {
    expect(await allowed(createApp(), 'http://localhost:5173')).toBe(true);
  });

  it('rejects an origin that is not configured', async () => {
    expect(await allowed(createApp(), qa)).toBe(false);
  });

  it('allows origins listed in ALLOWED_ORIGINS, ignoring spaces and trailing slashes', async () => {
    process.env.ALLOWED_ORIGINS = ` ${qa}/ , https://other.example.com`;
    const app = createApp();
    expect(await allowed(app, qa)).toBe(true);
    expect(await allowed(app, 'https://other.example.com')).toBe(true);
    expect(await allowed(app, 'http://localhost:5173')).toBe(true);
  });
});
