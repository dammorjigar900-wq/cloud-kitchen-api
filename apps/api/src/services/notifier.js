'use strict';
const config = require('../config');

/**
 * Pluggable notifier. Default: structured log. If ALERT_WEBHOOK_URL is set, also POSTs a
 * Slack-compatible JSON digest. Failures are swallowed (logged) so a flaky webhook can
 * never fail the stock check itself.
 */
function createNotifier({ webhookUrl = config.jobs.webhookUrl, log = console } = {}) {
  return {
    async notify(digest) {
      if (!digest.length) return;
      const total = digest.reduce((s, d) => s + d.items.length, 0);
      if (!config.isTest) log.warn(`[low-stock] ${total} new alert(s) across ${digest.length} outlet(s)`);
      if (!webhookUrl) return;
      const text = digest
        .map((d) => `*${d.outlet.code}* ${d.outlet.name}\n` + d.items
          .map((i) => `• ${i.sku} ${i.name}: ${i.quantity} left (reorder at ${i.reorderLevel}), suggest ${i.suggestedOrderQty}`).join('\n'))
        .join('\n\n');
      try {
        await fetch(webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      } catch (err) {
        log.error('[low-stock] webhook failed:', err.message);
      }
    },
  };
}

module.exports = { createNotifier };
