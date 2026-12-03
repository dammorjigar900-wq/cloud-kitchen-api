'use strict';
const router = require('express').Router();
router.use('/auth', require('./auth'));
router.use('/stock', require('./stock'));
router.use('/purchase-orders', require('./purchaseOrders'));
router.use('/alerts', require('./alerts'));
router.use('/', require('./masterData'));
module.exports = router;
