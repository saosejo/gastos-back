// An in-memory stand-in for the Capture model. Documents are built with the real
// schema, so defaults, casting and required fields behave as in the database, and
// then kept in an array, so tests can check what was stored.
const { isDeepStrictEqual } = require('util');

const comparable = (value) => {
  if (value instanceof Date) return value.getTime();
  if (value?._bsontype === 'ObjectId') return String(value);
  return value ?? null;
};

const equals = (actual, expected) => {
  // As in MongoDB, an array matches a value that it contains.
  if (Array.isArray(actual) && !Array.isArray(expected)) {
    return actual.some((item) => equals(item, expected));
  }
  const [a, b] = [comparable(actual), comparable(expected)];
  // An ObjectId equals its string, and a date equals its ISO string.
  if (typeof a === 'number' && typeof b === 'string' && actual instanceof Date) {
    return a === Date.parse(b);
  }
  return isDeepStrictEqual(a, b);
};

const OPERATORS = {
  $eq: equals,
  $ne: (actual, expected) => !equals(actual, expected),
  $in: (actual, list) => list.some((expected) => equals(actual, expected)),
  $exists: (actual, expected) => (actual !== undefined) === Boolean(expected),
  $gt: (actual, expected) => actual != null && comparable(actual) > comparable(expected),
  $gte: (actual, expected) => actual != null && comparable(actual) >= comparable(expected),
  $lt: (actual, expected) => actual != null && comparable(actual) < comparable(expected),
  $lte: (actual, expected) => actual != null && comparable(actual) <= comparable(expected),
};

const isOperatorObject = (value) =>
  value !== null && typeof value === 'object' && Object.keys(value).some((key) => key.startsWith('$'));

const valueAt = (doc, path) => path.split('.').reduce((value, key) => value?.[key], doc);

const matches = (doc, filter = {}) =>
  Object.entries(filter).every(([field, expected]) => {
    if (field === '$and') return expected.every((part) => matches(doc, part));
    if (field === '$or') return expected.some((part) => matches(doc, part));
    const actual = valueAt(doc, field);
    if (!isOperatorObject(expected)) return equals(actual, expected);
    return Object.entries(expected).every(([operator, operand]) => {
      if (!OPERATORS[operator]) throw new Error(`The fake model does not support ${operator}`);
      return OPERATORS[operator](actual, operand);
    });
  });

const sorted = (docs, order = {}) =>
  [...docs].sort((a, b) => {
    for (const [field, direction] of Object.entries(order)) {
      const [x, y] = [comparable(a[field]), comparable(b[field])];
      if (x !== y) return (x > y ? 1 : -1) * (direction === -1 || direction === 'desc' ? -1 : 1);
    }
    return 0;
  });

/** `build(fields)` turns raw fields into what the database would hold. */
// `hydrate(doc, paths)` turns a stored record into what a read returns, given the
// populated paths. Other tests use it to stand in for models with documents.
function createFakeCaptureModel(build, { hydrate = (doc) => doc } = {}) {
  let docs = [];
  let failing = false;
  let failsWhen = () => false;
  let nextId = 0;

  const run = async (args, operation, method) => {
    await new Promise((resolve) => setImmediate(resolve));
    if (failing || failsWhen(method, args)) {
      // Real driver errors can quote the values of the query that failed.
      throw new Error(`db down while running ${JSON.stringify(args)}`);
    }
    return operation();
  };

  /** A promise that also accepts the usual query modifiers. */
  const query = (method, args, operation) => {
    const options = {};
    const paths = [];
    const read = (result) => {
      if (Array.isArray(result)) return result.map((doc) => hydrate(doc, paths));
      return result && result._id ? hydrate(result, paths) : result;
    };
    const promise = () => run(args, () => read(operation(options)), method);
    const chain = {
      sort: (order) => { options.sort = order; return chain; },
      limit: (count) => { options.limit = count; return chain; },
      lean: () => chain,
      populate: (path) => { paths.push(path?.path ?? path); return chain; },
      select: () => chain,
      exec: () => promise(),
      then: (resolve, reject) => promise().then(resolve, reject),
      catch: (reject) => promise().catch(reject),
    };
    return chain;
  };

  const select = (filter, options = {}) =>
    sorted(docs.filter((doc) => matches(doc, filter)), options.sort).slice(0, options.limit);

  const copy = (doc) => (doc ? { ...doc } : null);

  const insert = (fields) => {
    const doc = build({ ...fields });
    doc._id = doc._id ?? `capture-${++nextId}`;
    docs.push(doc);
    return { ...doc };
  };

  const apply = (doc, update) => {
    const { $set = {}, $unset = {}, $inc = {}, $setOnInsert, $pull = {}, $push = {}, $addToSet = {}, ...plain } = update;
    Object.assign(doc, plain, $set);
    Object.entries($pull).forEach(([field, value]) => {
      doc[field] = (doc[field] ?? []).filter((item) => !equals(item, value));
    });
    Object.entries($push).forEach(([field, value]) => { doc[field] = [...(doc[field] ?? []), value]; });
    Object.entries($addToSet).forEach(([field, value]) => {
      if (!equals(doc[field] ?? [], value)) doc[field] = [...(doc[field] ?? []), value];
    });
    Object.entries($inc).forEach(([field, step]) => { doc[field] = (doc[field] ?? 0) + step; });
    Object.keys($unset).forEach((field) => delete doc[field]);
  };

  const change = (filter, update, options = {}) => {
    const doc = select(filter, options)[0];
    if (!doc) {
      if (!options.upsert) return { before: null, after: null };
      return { before: null, after: insert({ ...filter, ...update.$setOnInsert, ...update.$set }) };
    }
    const before = { ...doc };
    apply(doc, update);
    return { before, after: { ...doc } };
  };

  const remove = (filter) => {
    const doc = select(filter)[0];
    docs = docs.filter((kept) => kept !== doc);
    return doc ?? null;
  };

  return {
    create: jest.fn((fields) => run([fields], () => insert(fields), 'create')),
    findById: jest.fn((id) => query('findById', [id], () => copy(select({ _id: id })[0]))),
    deleteOne: jest.fn((filter) => query('deleteOne', [filter], () => ({ deletedCount: remove(filter) ? 1 : 0 }))),
    findByIdAndDelete: jest.fn((id) => query('findByIdAndDelete', [id], () => remove({ _id: id }))),
    find: jest.fn((filter) => query('find', [filter], (options) => select(filter, options).map(copy))),
    findOne: jest.fn((filter) => query('findOne', [filter], (options) => copy(select(filter, options)[0]))),
    exists: jest.fn((filter) => query('exists', [filter], () => {
      const doc = select(filter)[0];
      return doc ? { _id: doc._id } : null;
    })),
    countDocuments: jest.fn((filter) => query('countDocuments', [filter], () => select(filter).length)),
    findOneAndUpdate: jest.fn((filter, update, options = {}) =>
      query('findOneAndUpdate', [filter, update], (chained) => {
        const { before, after } = change(filter, update, { ...chained, ...options });
        return options.new || options.returnDocument === 'after' ? after : before;
      })),
    findByIdAndUpdate: jest.fn((id, update, options = {}) => query('findByIdAndUpdate', [id, update], () => {
      const { before, after } = change({ _id: id }, update, options);
      return options.new || options.returnDocument === 'after' ? after : before;
    })),
    updateOne: jest.fn((filter, update, options) => query('updateOne', [filter, update], () => {
      const { after } = change(filter, update, options);
      return { acknowledged: true, matchedCount: after ? 1 : 0, modifiedCount: after ? 1 : 0 };
    })),

    // For the tests only.
    stored: () => docs.map((doc) => ({ ...doc })),
    seed: (count, fields) => { for (let i = 0; i < count; i += 1) insert(fields); },
    fail: () => { failing = true; },
    /** Fails only the operations `predicate(method, args)` picks. */
    failWhen: (predicate) => { failsWhen = predicate; },
    /** Runs a write made by a document, subject to the same failures. */
    write: (method, args, operation) => run(args, operation, method),
    insert,
    /** Changes a stored record directly, as a saved document does. */
    patch: (id, changes) => { apply(select({ _id: id })[0], changes); },
    reset: () => { docs = []; failing = false; failsWhen = () => false; },
  };
}

module.exports = { createFakeCaptureModel };
