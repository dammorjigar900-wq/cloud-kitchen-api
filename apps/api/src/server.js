'use strict';
const mongoose = require('mongoose');
const config = require('./config');
const { createApp } = require('./app');
const { startJobs } = require('./jobs');

async function main() {
  await mongoose.connect(config.mongoUri);
  const server = createApp().listen(config.port, () => console.log(`API listening on :${config.port}`));
  const tasks = startJobs();

  const shutdown = async (sig) => {
    console.log(`${sig} received, shutting down`);
    tasks.forEach((t) => t.stop());
    server.close(async () => { await mongoose.disconnect(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  ['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => shutdown(s)));
}

main().catch((err) => { console.error(err); process.exit(1); });
