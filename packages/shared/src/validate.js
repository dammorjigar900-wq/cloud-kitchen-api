'use strict';

/**
 * Flatten a ZodError into { "lines.0.orderedQty": "message", _form: "message" }.
 * ONE shape for both sides: the API puts this in `error.fields` and a client
 * form library reads exactly the same keys from `validate()` below.
 */
function formatIssues(zodError) {
  const fields = {};
  for (const issue of zodError.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_form';
    if (!(key in fields)) fields[key] = issue.message; // first message per field wins
  }
  return fields;
}

/** Validate values against a shared schema. Safe to call in the browser. */
function validate(schema, values) {
  const result = schema.safeParse(values);
  return result.success
    ? { success: true, data: result.data, errors: {} }
    : { success: false, data: null, errors: formatIssues(result.error) };
}

module.exports = { formatIssues, validate };
