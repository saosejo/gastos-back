// The real model is loaded on purpose: these rules live in the schema.
const Capture = () => require('../models/capture');

const USER = '64b000000000000000000001';

describe('Capture model', () => {
  it('has its own collection', () => {
    expect(Capture().collection.collectionName).toBe('captures');
  });

  it('has no unique index, so no payment can be refused as a repeat', () => {
    const unique = Capture().schema.indexes().filter(([, options]) => options.unique);

    expect(unique).toEqual([]);
    Object.values(Capture().schema.paths)
      .filter((path) => path.path !== '_id')
      .forEach((path) => expect(path.options.unique).toBeFalsy());
  });

  it('requires an owner', () => {
    const errors = new (Capture())({}).validateSync()?.errors ?? {};

    expect(Object.keys(errors)).toContain('userId');
  });

  it('keeps every field of a capture', () => {
    expect(Object.keys(Capture().schema.paths)).toEqual(expect.arrayContaining([
      'userId', 'amount', 'merchant', 'text', 'source', 'eventId', 'occurredAt', 'occurredOn',
      'receivedAt', 'status', 'duplicateCount', 'lastDuplicateAt',
    ]));
  });

  it('keeps what reviewing a capture records', () => {
    expect(Object.keys(Capture().schema.paths)).toEqual(expect.arrayContaining(['expenseId', 'claimedAt', 'handledAt']));
  });

  it('starts pending and never received twice', () => {
    const capture = new (Capture())({ userId: USER });

    expect(capture.status).toBe('pending');
    expect(capture.duplicateCount).toBe(0);
  });

  it('allows only the three states of a capture', () => {
    const errorsFor = (status) =>
      new (Capture())({ userId: USER, status, receivedAt: new Date() }).validateSync()?.errors ?? {};

    ['pending', 'accepted', 'ignored'].forEach((status) => {
      expect(errorsFor(status).status).toBeUndefined();
    });
    expect(errorsFor('other').status).toBeDefined();
  });
});
