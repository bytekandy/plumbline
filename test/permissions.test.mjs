import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowsUpdate } from '../src/lib/permissions.js';

test('update on a page is allowed', () => {
  assert.equal(allowsUpdate({ operations: [{ operation: 'read', targetType: 'page' }, { operation: 'update', targetType: 'page' }] }), true);
});

test('read-only access is denied', () => {
  assert.equal(allowsUpdate({ operations: [{ operation: 'read', targetType: 'page' }, { operation: 'create', targetType: 'comment' }] }), false);
});

test('update on something other than the page is denied', () => {
  assert.equal(allowsUpdate({ operations: [{ operation: 'update', targetType: 'comment' }] }), false);
});

test('unexpected shapes deny instead of allow', () => {
  for (const body of [undefined, null, {}, [], { operations: null }, { operations: 'update' }, { operations: [null, 3] }, { results: [{ operation: 'update', targetType: 'page' }] }]) {
    assert.equal(allowsUpdate(body), false, JSON.stringify(body));
  }
});
