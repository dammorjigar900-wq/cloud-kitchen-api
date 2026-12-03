'use strict';
const router = require('express').Router();
const po = require('../services/poService');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { schemas } = require('@ckn/shared');

const idParam = validate(schemas.idParamSchema, 'params');
const buyers = ['admin', 'procurement', 'outlet_manager'];
const approvers = ['admin', 'procurement'];
const receivers = ['admin', 'outlet_manager', 'staff'];

router.use(authenticate);

router.get('/', validate(schemas.poListQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await po.list(req.valid.query, req.user))));
router.get('/:id', idParam, asyncHandler(async (req, res) => res.json({ data: await po.get(req.params.id, req.user) })));

// ---- lifecycle: draft -> submitted -> approved -> partially_received -> received  (+ rejected / cancelled)
router.post('/', authorize(...buyers), validate(schemas.poCreateSchema), asyncHandler(async (req, res) =>
  res.status(201).json({ data: await po.create(req.body, req.user) })));

router.patch('/:id', authorize(...buyers), idParam, validate(schemas.poUpdateSchema), asyncHandler(async (req, res) =>
  res.json({ data: await po.update(req.params.id, req.body, req.user) })));

router.post('/:id/submit', authorize(...buyers), idParam, validate(schemas.poNoteSchema), asyncHandler(async (req, res) =>
  res.json({ data: await po.transition(req.params.id, 'submitted', req.user, req.body.note) })));

router.post('/:id/approve', authorize(...approvers), idParam, validate(schemas.poNoteSchema), asyncHandler(async (req, res) =>
  res.json({ data: await po.transition(req.params.id, 'approved', req.user, req.body.note) })));

router.post('/:id/reject', authorize(...approvers), idParam, validate(schemas.poReasonSchema), asyncHandler(async (req, res) =>
  res.json({ data: await po.transition(req.params.id, 'rejected', req.user, req.body.reason) })));

router.post('/:id/cancel', authorize(...buyers), idParam, validate(schemas.poReasonSchema), asyncHandler(async (req, res) =>
  res.json({ data: await po.transition(req.params.id, 'cancelled', req.user, req.body.reason) })));

router.post('/:id/receive', authorize(...receivers), idParam, validate(schemas.poReceiveSchema), asyncHandler(async (req, res) =>
  res.json({ data: await po.receive(req.params.id, req.body, req.user) })));

module.exports = router;
