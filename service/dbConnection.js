const mongoose = require('mongoose');

/**
 * One database connection shared by all requests. A serverless instance can be
 * frozen between requests, so requests wait for the connection instead of
 * relying on one started in the background. A failed attempt is not cached.
 */
function createDbConnection({ uri, client = mongoose }) {
  let pending = null;

  const connect = () => {
    if (!pending) {
      // Started inside `then` so that a synchronous throw also rejects.
      pending = Promise.resolve()
        .then(() => client.connect(uri))
        .catch((error) => {
          pending = null;
          console.error('❌ MongoDB connection error:', error);
          throw error;
        });
    }
    return pending;
  };

  const isConnected = () => client.connection.readyState === 1;

  return { connect, isConnected };
}

module.exports = { createDbConnection };
