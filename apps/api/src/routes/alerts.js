'use strict';
const router = require('express').Router();
const alerts = require('../services/alertService');
const { createNotifier } = require('../services/notifier');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { schemas } = require('@ckn/shared');

router.use(authenticate);

router.get('/', validate(schemas.alertListQuerySchema, 'query'), asyncHandler(async (req, res) =>
  res.json(await alerts.list(req.valid.query, req.user))));

// Manual trigger of the same function the cron job runs.
router.post('/run', authorize('admin'), asyncHandler(async (_req, res) =>
  res.json({ data: await alerts.runLowStockCheck({ notifier: createNotifier() }) })));

router.post('/:id/acknowledge', authorize('admin', 'outlet_manager'), validate(schemas.idParamSchema, 'params'), asyncHandler(async (req, res) =>
  res.json({ data: await alerts.acknowledge(req.params.id, req.user) })));

module.exports = router;
