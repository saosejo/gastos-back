/**
 * Answers a body that could not be read with JSON. The error is neither echoed
 * nor logged: a parser message quotes the body, which may hold a password.
 * Other errors are passed on.
 */
const bodyErrorHandler = (error, req, res, next) => {
  // The body parser marks its client errors with `expose` and a 4xx status, but
  // not all of them with a type. The router's error for a malformed URL has a
  // 4xx status too, and no `expose`: it is not about the body.
  if (!error.expose || !(error.status >= 400 && error.status < 500)) return next(error);

  const message = error.type === 'entity.parse.failed' ? 'Invalid JSON' : 'The request body could not be read';
  res.status(error.status).json({ message });
};

module.exports = { bodyErrorHandler };
