jest.mock('../models/list', () => ({ findById: jest.fn() }));

const List = require('../models/list');
const { isListOwner, isListMember, getListForUser, requireListAccess } = require('../service/listAccess');
const { ids, aList } = require('./helpers');

beforeEach(() => jest.resetAllMocks());

describe('isListOwner / isListMember', () => {
  it('treats the creator as owner and member', () => {
    expect(isListOwner(aList(), ids.owner)).toBe(true);
    expect(isListMember(aList(), ids.owner)).toBe(true);
  });

  it('treats a shared user as member but not owner', () => {
    expect(isListOwner(aList(), ids.member)).toBe(false);
    expect(isListMember(aList(), ids.member)).toBe(true);
  });

  it('refuses anyone else', () => {
    expect(isListMember(aList(), ids.stranger)).toBe(false);
  });

  it('compares IDs by value, not by type', () => {
    const objectIdLike = { toString: () => ids.owner };
    expect(isListOwner(aList({ createdBy: objectIdLike }), ids.owner)).toBe(true);
  });
});

describe('getListForUser', () => {
  it('returns 404 for something that is not an ID, without querying', async () => {
    const result = await getListForUser('undefined', ids.owner);
    expect(result).toEqual({ status: 404, message: 'List not found' });
    expect(List.findById).not.toHaveBeenCalled();
  });

  it('returns 404 when the list does not exist', async () => {
    List.findById.mockResolvedValue(null);
    expect((await getListForUser(ids.list, ids.owner)).status).toBe(404);
  });

  it('returns 403 for a user outside the list', async () => {
    List.findById.mockResolvedValue(aList());
    expect((await getListForUser(ids.list, ids.stranger)).status).toBe(403);
  });

  it('returns the list for a member', async () => {
    const list = aList();
    List.findById.mockResolvedValue(list);
    expect((await getListForUser(ids.list, ids.member)).list).toBe(list);
  });

  it('refuses a member when only the owner is allowed', async () => {
    List.findById.mockResolvedValue(aList());
    expect((await getListForUser(ids.list, ids.member, { ownerOnly: true })).status).toBe(403);
    expect((await getListForUser(ids.list, ids.owner, { ownerOnly: true })).list).toBeDefined();
  });
});

describe('requireListAccess', () => {
  const run = async (req, options) => {
    const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };
    const next = jest.fn();
    await requireListAccess(options)(req, res, next);
    return { res, next };
  };

  it('puts the list on the request and continues', async () => {
    const list = aList();
    List.findById.mockResolvedValue(list);
    const req = { params: { listId: ids.list }, user: ids.member };

    const { next } = await run(req);

    expect(req.list).toBe(list);
    expect(next).toHaveBeenCalled();
  });

  it('answers with the access error and does not continue', async () => {
    List.findById.mockResolvedValue(aList());
    const { res, next } = await run({ params: { listId: ids.list }, user: ids.stranger });

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('can read the list ID from somewhere else', async () => {
    List.findById.mockResolvedValue(aList());
    const req = { params: {}, body: { listId: ids.list }, user: ids.owner };

    const { next } = await run(req, { listIdFrom: (r) => r.body.listId });

    expect(next).toHaveBeenCalled();
  });

  it('answers 500 when the database fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    List.findById.mockRejectedValue(new Error('db down'));
    const { res, next } = await run({ params: { listId: ids.list }, user: ids.owner });

    expect(res.status).toHaveBeenCalledWith(500);
    expect(next).not.toHaveBeenCalled();
  });
});
