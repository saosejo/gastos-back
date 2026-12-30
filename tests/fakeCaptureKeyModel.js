// An in-memory stand-in for the CaptureKey model. It keeps what was stored, so
// tests can check the outcome instead of which query was used to get there.

/** Compares values the way an ID column would: an ObjectId equals its string. */
const matches = (doc, filter = {}) =>
  Object.entries(filter).every(([field, value]) => String(doc[field]) === String(value));

function createFakeCaptureKeyModel() {
  let docs = [];
  let failing = false;

  /** Runs on a later tick, so two requests can interleave as they would with a database. */
  const run = async (args, operation) => {
    await new Promise((resolve) => setImmediate(resolve));
    if (failing) {
      // Real driver errors can quote the values of the query that failed.
      throw new Error(`db down while running ${JSON.stringify(args)}`);
    }
    return operation();
  };

  /** A promise that also accepts the usual query modifiers. */
  const query = (args, operation) => {
    const promise = () => run(args, operation);
    const chain = {
      lean: () => chain,
      select: () => chain,
      exec: () => promise(),
      then: (resolve, reject) => promise().then(resolve, reject),
      catch: (reject) => promise().catch(reject),
    };
    return chain;
  };

  const insert = (fields) => {
    // The unique index on userId.
    if (docs.some((doc) => String(doc.userId) === String(fields.userId))) {
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    }
    const doc = { ...fields };
    docs.push(doc);
    return { ...doc };
  };

  const apply = (doc, update) => {
    const { $set = {}, $unset = {}, $setOnInsert, ...plain } = update;
    Object.assign(doc, plain, $set);
    Object.keys($unset).forEach((field) => delete doc[field]);
  };

  /** Returns the documents before and after the change. */
  const upsert = (filter, update, options = {}) => {
    const doc = docs.find((candidate) => matches(candidate, filter));
    if (doc) {
      const before = { ...doc };
      apply(doc, update);
      return { before, after: { ...doc } };
    }
    if (!options.upsert) return { before: null, after: null };
    const created = { ...filter };
    apply(created, { ...update, $set: { ...update.$setOnInsert, ...update.$set } });
    return { before: null, after: insert(created) };
  };

  const remove = (filter, many) => {
    const found = docs.filter((doc) => matches(doc, filter)).slice(0, many ? undefined : 1);
    docs = docs.filter((doc) => !found.includes(doc));
    return found;
  };

  return {
    findOne: jest.fn((filter) => query([filter], () => {
      const doc = docs.find((candidate) => matches(candidate, filter));
      return doc ? { ...doc } : null;
    })),
    exists: jest.fn((filter) => query([filter], () =>
      (docs.some((doc) => matches(doc, filter)) ? { _id: 'capture-key-id' } : null))),
    create: jest.fn((fields) => run([fields], () => insert(fields))),
    findOneAndUpdate: jest.fn((filter, update, options) => query([filter, update], () => {
      const { before, after } = upsert(filter, update, options);
      return options?.new || options?.returnDocument === 'after' ? after : before;
    })),
    updateOne: jest.fn((filter, update, options) => query([filter, update], () => {
      upsert(filter, update, options);
      return { acknowledged: true };
    })),
    replaceOne: jest.fn((filter, replacement, options = {}) => query([filter, replacement], () => {
      const removed = remove(filter, false);
      if (removed.length || options.upsert) insert({ ...filter, ...replacement });
      return { acknowledged: true };
    })),
    deleteOne: jest.fn((filter) => query([filter], () => ({ deletedCount: remove(filter, false).length }))),
    deleteMany: jest.fn((filter) => query([filter], () => ({ deletedCount: remove(filter, true).length }))),
    findOneAndDelete: jest.fn((filter) => query([filter], () => remove(filter, false)[0] ?? null)),

    // For the tests only.
    stored: () => docs.map((doc) => ({ ...doc })),
    change: (userId, fields) => Object.assign(docs.find((doc) => matches(doc, { userId })), fields),
    fail: () => { failing = true; },
    reset: () => { docs = []; failing = false; },
  };
}

module.exports = { createFakeCaptureKeyModel };
