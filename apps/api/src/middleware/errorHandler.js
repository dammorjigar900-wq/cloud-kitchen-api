'use strict';
const mongoose = require('mongoose');
const config = require('../config');
const AppError = require('../utils/AppError');

const notFound = (req, _res, next) => next(AppError.notFound(`Route ${req.method} ${req.originalUrl}`));

/** Map Mongoose validation errors onto the same { fields } shape the shared schemas produce. */
const mongooseFields = (err) =>
  Object.fromEntries(Object.entries(err.errors).map(([path, e]) => [path, e.message]));

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, _next) => {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong';
  let fields;

  if (err instanceof AppError) {
    ({ status, code, message, fields } = err);
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 422; code = 'VALIDATION_ERROR'; message = 'Validation failed'; fields = mongooseFields(err);
  } else if (err instanceof mongoose.Error.CastError) {
    status = 400; code = 'BAD_REQUEST'; message = `Invalid value for ${err.path}`;
  } else if (err instanceof mongoose.Error.VersionError) {
    status = 409; code = 'CONFLICT'; message = 'The record was modified by someone else; reload and retry';
  } else if (err && (err.code === 11000 || err.code === 11001)) {
    status = 409; code = 'DUPLICATE_KEY';
    const keys = Object.keys(err.keyPattern || {});
    message = keys.length ? `A record with this ${keys.join(', ')} already exists` : 'Duplicate record';
    if (keys.length) fields = Object.fromEntries(keys.map((k) => [k, 'Already exists']));
  } else if (err && err.type === 'entity.parse.failed') {
    status = 400; code = 'INVALID_JSON'; message = 'Request body is not valid JSON';
  } else if (err && err.type === 'entity.too.large') {
    status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Request body too large';
  }

  if (status >= 500) {
    // eslint-disable-next-line no-console
    if (!config.isTest) console.error(`[${req.method} ${req.originalUrl}]`, err);
    message = config.isProd ? 'Something went wrong' : (err.message || message);
  }

  res.status(status).json({ error: { code, message, ...(fields ? { fields } : {}) } });
};

module.exports = { notFound, errorHandler };
