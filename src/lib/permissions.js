/**
 * Decide from Confluence's "permitted operations" answer whether the user may edit a page.
 * Kept separate from the network call so it can be tested.
 *
 * The v2 endpoint GET /wiki/api/v2/pages/{id}/operations answers with
 *   { operations: [ { operation: 'update', targetType: 'page' }, ... ] }
 * Anything we do not recognise counts as "no": a wrong guess must deny, never allow.
 */
export const allowsUpdate = (body) =>
  Array.isArray(body?.operations) &&
  body.operations.some((item) => item?.operation === 'update' && item?.targetType === 'page');
