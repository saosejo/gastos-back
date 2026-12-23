// service/listAccess.js
// The single place that decides who may use a list.
const mongoose = require('mongoose');
const List = require('../models/list');

const sameId = (a, b) => String(a) === String(b);

const isListOwner = (list, userId) => sameId(list.createdBy, userId);

const isListMember = (list, userId) =>
  isListOwner(list, userId) || (list.sharedWith || []).some((id) => sameId(id, userId));

/**
 * Loads a list and checks the user may use it.
 * Returns `{ list }`, or `{ status, message }` when the list is missing (404) or forbidden (403).
 * `ownerOnly` limits access to the user who created the list.
 */
async function getListForUser(listId, userId, { ownerOnly = false } = {}) {
  if (!mongoose.isValidObjectId(listId)) {
    return { status: 404, message: 'List not found' };
  }

  const list = await List.findById(listId);
  if (!list) {
    return { status: 404, message: 'List not found' };
  }

  const allowed = ownerOnly ? isListOwner(list, userId) : isListMember(list, userId);
  if (!allowed) {
    return { status: 403, message: 'Access denied' };
  }

  return { list };
}

/**
 * Express middleware: lets the request through only when the logged in user may use the list.
 * Puts the list on `req.list`. Use after `authMiddleware`.
 * `listIdFrom` says where the list ID is; by default `req.params.listId`.
 */
const requireListAccess = ({ ownerOnly = false, listIdFrom = (req) => req.params.listId } = {}) =>
  async (req, res, next) => {
    try {
      const result = await getListForUser(listIdFrom(req), req.user, { ownerOnly });
      if (!result.list) {
        return res.status(result.status).send({ message: result.message });
      }
      req.list = result.list;
      return next();
    } catch (error) {
      console.error('Error checking list access:', error);
      return res.status(500).send({ message: 'Internal server error' });
    }
  };

module.exports = { isListOwner, isListMember, getListForUser, requireListAccess };
