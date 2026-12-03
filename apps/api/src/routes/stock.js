'use strict';
const router = require('express').Router();
const stock = require('../services/stockService');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, authorize, assertOutletAccess, isOutletScoped } = require('../middleware/auth');
const { schemas } = require('@ckn/shared');

router.use(authenticate);

/** Outlet-scoped users are always pinned to their own outlet, whatever they ask for. */
const scopeOutlet = (req, queryOutlet) => (isOutletScoped(req.user) ? String(req.user.outlet) : queryOutlet);

router.get('/summary', validate(schemas.stockSummaryQuerySchema, 'query'), asyncHandler(async (req, res) => {
  const q = req.valid.query;
  res.json(await stock.summaryPerLocation({ ...q, outlet: scopeOutlet(req, q.outlet) }));
}));

router.get('/levels', validate(schemas.stockLevelsQuerySchema, 'query'), asyncHandler(async (req, res) => {
  const q = req.valid.query;
  res.json(await stock.listLevels({ ...q, outlet: scopeOutlet(req, q.outlet) }));
}));

router.post('/adjust', authorize('admin', 'outlet_manager', 'staff'), validate(schemas.stockAdjustSchema), asyncHandler(async (req, res) => {
  assertOutletAccess(req.user, req.body.outlet);
  const { level, movement } = await stock.adjust(req.body, req.user);
  res.status(201).json({ data: { quantity: level.quantity, movement } });
}));

router.post('/transfer', authorize('admin', 'outlet_manager'), validate(schemas.stockTransferSchema), asyncHandler(async (req, res) => {
  assertOutletAccess(req.user, req.body.fromOutlet); // you can only send stock out of your own outlet
  const { from, to } = await stock.transfer(req.body, req.user);
  res.status(201).json({ data: { from: { quantity: from.quantity }, to: { quantity: to.quantity } } });
}));

router.put('/:outletId/:itemId/settings', authorize('admin', 'procurement', 'outlet_manager'),
  validate(schemas.stockKeyParamsSchema, 'params'), validate(schemas.stockSettingsSchema), asyncHandler(async (req, res) => {
    assertOutletAccess(req.user, req.params.outletId);
    res.json({ data: await stock.setSettings(req.params.outletId, req.params.itemId, req.body) });
  }));

module.exports = router;
