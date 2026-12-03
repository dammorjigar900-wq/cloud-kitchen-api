const { MongoMemoryReplSet } = require('mongodb-memory-server');

// One in-memory single-node REPLICA SET for the whole run (transactions need a replica set).
module.exports = async () => {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  process.env.MONGO_URI_TEST = rs.getUri();
  global.__REPLSET__ = rs;
};
