const request = require('supertest');
const { createApp } = require('../app');
const { createDbConnection } = require('../service/dbConnection');

/** A stand-in for mongoose whose `connect` the test controls. */
const fakeMongoose = (connect) => {
  const client = { connection: { readyState: 0 } };
  client.connect = jest.fn(async (uri) => {
    await connect(uri);
    client.connection.readyState = 1;
  });
  return client;
};

const connectionFor = (client) => createDbConnection({ client, uri: 'mongodb://db.test' });

const appFor = (db) => createApp({ connectDb: db.connect, isDbConnected: db.isConnected });

describe('createDbConnection', () => {
  it('shares one attempt between concurrent callers', async () => {
    const client = fakeMongoose(async () => {});
    const db = connectionFor(client);

    await Promise.all([db.connect(), db.connect()]);
    await db.connect();

    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(client.connect).toHaveBeenCalledWith('mongodb://db.test');
    expect(db.isConnected()).toBe(true);
  });

  it('tries again after a failed attempt', async () => {
    const connect = jest.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue();
    const db = connectionFor(fakeMongoose(connect));

    await expect(db.connect()).rejects.toThrow('timeout');
    await db.connect();

    expect(db.isConnected()).toBe(true);
  });
});

describe('requests and the database connection', () => {
  const origin = 'http://localhost:5173';
  const failing = () => connectionFor(fakeMongoose(async () => { throw new Error('timeout'); }));

  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => console.error.mockRestore());

  it('waits for the connection before /status answers', async () => {
    const db = connectionFor(fakeMongoose(() => new Promise((resolve) => setTimeout(resolve, 20))));

    const res = await request(appFor(db)).get('/status');

    expect(res.body).toMatchObject({ status: 'ok', mongoConnected: true });
  });

  it('reports a failed connection on /status', async () => {
    const res = await request(appFor(failing())).get('/status');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'error', mongoConnected: false });
  });

  it.each(['/api/users/register', '/api/list', '/api/capture-key', '/api/captures'])(
    'answers 503 with CORS headers on %s when the database is unreachable',
    async (path) => {
      const res = await request(appFor(failing())).post(path).set('Origin', origin).send({});

      expect(res.status).toBe(503);
      expect(res.body).toEqual({ message: 'Database unavailable' });
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    },
  );

  it('does not connect for a preflight', async () => {
    const connectDb = jest.fn();

    await request(createApp({ connectDb }))
      .options('/api/users/register')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST');

    expect(connectDb).not.toHaveBeenCalled();
  });
});
