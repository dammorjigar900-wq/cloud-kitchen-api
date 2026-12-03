const crypto = require('crypto');
const mongoose = require('mongoose');

const models = () => {
  ['User', 'Outlet', 'Supplier', 'Item', 'StockLevel', 'StockMovement', 'PurchaseOrder', 'Counter', 'Alert']
    .forEach((m) => require(`../../src/models/${m}`));
  return Object.values(mongoose.models);
};

async function connect() {
  await mongoose.connect(process.env.MONGO_URI_TEST, { dbName: `t_${crypto.randomBytes(5).toString('hex')}` });
  await Promise.all(models().map((m) => m.init())); // build indexes (incl. the partial unique alert index)
}
async function clear() {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}
async function disconnect() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
module.exports = { connect, clear, disconnect };
