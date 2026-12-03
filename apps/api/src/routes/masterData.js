'use strict';
const router = require('express').Router();
const Outlet = require('../models/Outlet');
const Supplier = require('../models/Supplier');
const Item = require('../models/Item');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { schemas } = require('@ckn/shared');

/** Tiny CRUD factory: identical behaviour for outlets, suppliers and items. */
function crud({ path, Model, label, createSchema, updateSchema, writeRoles, sort, populate }) {
  router.get(path, authenticate, asyncHandler(async (req, res) => {
    const filter = req.query.active === undefined ? {} : { active: req.query.active === 'true' };
    let q = Model.find(filter).sort(sort);
    if (populate) q = q.populate(populate);
    res.json({ data: await q.lean() });
  }));
  router.get(`${path}/:id`, authenticate, validate(schemas.idParamSchema, 'params'), asyncHandler(async (req, res) => {
    const doc = await Model.findById(req.params.id).lean();
    if (!doc) throw AppError.notFound(label);
    res.json({ data: doc });
  }));
  router.post(path, authenticate, authorize(...writeRoles), validate(createSchema), asyncHandler(async (req, res) => {
    res.status(201).json({ data: await Model.create(req.body) });
  }));
  router.patch(`${path}/:id`, authenticate, authorize(...writeRoles), validate(schemas.idParamSchema, 'params'), validate(updateSchema),
    asyncHandler(async (req, res) => {
      const doc = await Model.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true, runValidators: true });
      if (!doc) throw AppError.notFound(label);
      res.json({ data: doc });
    }));
}

crud({ path: '/outlets', Model: Outlet, label: 'Outlet', createSchema: schemas.outletCreateSchema, updateSchema: schemas.outletUpdateSchema, writeRoles: ['admin'], sort: { code: 1 } });
crud({ path: '/suppliers', Model: Supplier, label: 'Supplier', createSchema: schemas.supplierCreateSchema, updateSchema: schemas.supplierUpdateSchema, writeRoles: ['admin', 'procurement'], sort: { name: 1 } });
crud({ path: '/items', Model: Item, label: 'Item', createSchema: schemas.itemCreateSchema, updateSchema: schemas.itemUpdateSchema, writeRoles: ['admin', 'procurement'], sort: { sku: 1 } });

module.exports = router;
