const jwt = require('jsonwebtoken');

/** A valid Authorization header value for the given user ID. */
const authHeaderFor = (userId) =>
  `Bearer ${jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;

/** Mimics `Model.method(...).populate(...)`, the shape the routes await. */
const populatable = (value) => ({ populate: jest.fn().mockResolvedValue(value) });

/** Makes `new Model(doc)` return `doc` plus an `_id` and a `save` that resolves. */
const mockConstructor = (Model, _id) =>
  Model.mockImplementation(function (doc) {
    Object.assign(this, doc, { _id });
    this.save = jest.fn().mockResolvedValue(this);
  });

/** Valid MongoDB ObjectId strings, used as stable IDs in tests. */
const ids = {
  owner: '64b000000000000000000001',
  member: '64b000000000000000000002',
  stranger: '64b000000000000000000003',
  list: '64b0000000000000000000a1',
  expense: '64b0000000000000000000e1',
};

/** A list as loaded by `List.findById`, with the methods the routes call. */
const aList = (overrides = {}) => ({
  _id: ids.list,
  createdBy: ids.owner,
  sharedWith: [ids.member],
  categories: [],
  expenses: [],
  populate: jest.fn().mockImplementation(function () { return Promise.resolve(this); }),
  save: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

module.exports = { authHeaderFor, populatable, mockConstructor, ids, aList };
