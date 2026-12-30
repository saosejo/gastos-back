// The real models are loaded on purpose: these rules live in the schemas.
const CaptureKey = () => require('../models/captureKey');
const User = require('../models/user');

describe('CaptureKey model', () => {
  it('has its own collection', () => {
    expect(CaptureKey().collection.collectionName).toBe('capturekeys');
  });

  it('allows only one key per user', () => {
    expect(CaptureKey().schema.indexes()).toContainEqual([
      { userId: 1 },
      expect.objectContaining({ unique: true }),
    ]);
  });

  it('requires an owner and a hash', () => {
    const errors = new (CaptureKey())({}).validateSync()?.errors ?? {};

    expect(Object.keys(errors)).toEqual(expect.arrayContaining(['userId', 'keyHash']));
  });

  it('keeps the fields the service writes, and no plain key', () => {
    const Model = CaptureKey();

    expect(Object.keys(Model.schema.paths)).toEqual(
      expect.arrayContaining(['userId', 'keyHash', 'createdAt', 'lastUsedAt']),
    );
    expect(Model.schema.path('key')).toBeUndefined();
  });

  it('adds nothing about capture keys to the user, who is shown to other list members', () => {
    expect(Object.keys(User.schema.paths).filter((path) => /key|capture/i.test(path))).toEqual([]);
  });
});
