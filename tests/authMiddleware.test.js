const jwt = require('jsonwebtoken');
const { authMiddleware, signToken } = require('../service/authMiddleware');

const run = (headers = {}) => {
  const req = { header: (name) => headers[name] };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  authMiddleware(req, res, next);
  return { req, res, next };
};

describe('authMiddleware', () => {
  it('rejects a request without a token', () => {
    const { res, next } = run();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an invalid token', () => {
    const { res, next } = run({ Authorization: 'Bearer not-a-token' });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a token signed with another secret', () => {
    const forged = jwt.sign({ userId: 'u1' }, 'other-secret');
    const { res, next } = run({ Authorization: `Bearer ${forged}` });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an expired token', () => {
    const expired = jwt.sign({ userId: 'u1' }, process.env.JWT_SECRET, { expiresIn: -10 });
    const { res, next } = run({ Authorization: `Bearer ${expired}` });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('puts the user ID on the request for a valid token', () => {
    const token = signToken({ _id: 'u1' });
    const { req, next } = run({ Authorization: `Bearer ${token}` });
    expect(req.user).toBe('u1');
    expect(next).toHaveBeenCalled();
  });

  it('also accepts a token without the Bearer prefix', () => {
    const token = signToken({ _id: 'u1' });
    const { req, next } = run({ Authorization: token });
    expect(req.user).toBe('u1');
    expect(next).toHaveBeenCalled();
  });
});

describe('signToken', () => {
  it('creates a token that expires in 10 hours', () => {
    const { userId, exp, iat } = jwt.verify(signToken({ _id: 'u1' }), process.env.JWT_SECRET);
    expect(userId).toBe('u1');
    expect(exp - iat).toBe(10 * 60 * 60);
  });
});

describe('authMiddleware hardening', () => {
  it('rejects a token signed with an unexpected algorithm', () => {
    const hs512 = jwt.sign({ userId: 'u1' }, process.env.JWT_SECRET, { algorithm: 'HS512' });
    const { res, next } = run({ Authorization: `Bearer ${hs512}` });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('does not log request headers, which contain the token', () => {
    const log = jest.spyOn(console, 'log');
    run({ Authorization: `Bearer ${signToken({ _id: 'u1' })}` });
    expect(log).not.toHaveBeenCalled();
  });
});
