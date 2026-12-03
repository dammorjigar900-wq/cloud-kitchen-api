'use strict';
const cron = require('node-cron');
const config = require('../config');
const { runLowStockCheck } = require('../services/alertService');
const { createNotifier } = require('../services/notifier');

let running = false; // in-process overlap guard; cross-instance safety comes from the unique partial index

async function tick(notifier) {
  if (running) return;
  running = true;
  try {
    const r = await runLowStockCheck({ notifier });
    if (!config.isTest) console.log('[low-stock] run complete', r);
  } catch (err) {
    console.error('[low-stock] run failed', err);
  } finally {
    running = false;
  }
}

function startJobs() {
  if (!config.jobs.enabled) return [];
  const notifier = createNotifier();
  const task = cron.schedule(config.jobs.lowStockCron, () => tick(notifier), { timezone: config.jobs.timezone });
  return [task];
}

module.exports = { startJobs };
