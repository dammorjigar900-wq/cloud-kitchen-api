'use strict';
// For external schedulers (k8s CronJob, system cron): `npm run job:low-stock`
const mongoose = require('mongoose');
const config = require('../config');
const { runLowStockCheck } = require('../services/alertService');
const { createNotifier } = require('../services/notifier');

(async () => {
  await mongoose.connect(config.mongoUri);
  const result = await runLowStockCheck({ notifier: createNotifier() });
  console.log(JSON.stringify(result));
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
