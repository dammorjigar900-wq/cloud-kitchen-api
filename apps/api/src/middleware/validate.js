'use strict';
const { formatIssues } = require('@ckn/shared');
const AppError = require('../utils/AppError');

/**
 * validate(schema, 'body' | 'query' | 'params')
 * Runs the SHARED schema (the very same object a client form uses) and replaces
 * the request part with the parsed + normalised data. Unknown keys are stripped.
 * Parsed query/params live on req.valid because req.query may be read-only.
 */
const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source] ?? {});
  if (!result.success) return next(AppError.invalid(formatIssues(result.error)));
  if (source === 'body') req.body = result.data;
  else req.valid = { ...(req.valid || {}), [source]: result.data };
  return next();
};

module.exports = validate;
