/**
 * Wraps a route handler or middleware so that a failure answers 500.
 * Only the error name is logged: a database error can quote the query, which
 * here holds key hashes and payment details.
 */
const safeHandler = (label) => (handler) => async (req, res, next) => {
  try {
    await handler(req, res, next);
  } catch (error) {
    console.error(`${label} request failed:`, error.name);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { safeHandler };
