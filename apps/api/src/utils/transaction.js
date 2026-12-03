'use strict';
const mongoose = require('mongoose');

/**
 * Run `fn(session)` in a transaction (needs a replica set / Atlas; the local
 * docker-compose and the test suite both use one). The driver retries
 * transient errors automatically.
 */
async function withTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await fn(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = { withTransaction };
