import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timingSafeEqual, headerSecret } from '../src/auth.js';

test('timingSafeEqual accepts only exact matches', async () => {
  assert.equal(await timingSafeEqual('s3cret-value', 's3cret-value'), true);
  assert.equal(await timingSafeEqual('s3cret-value', 's3cret-valuf'), false);
  assert.equal(await timingSafeEqual('short', 'a-much-longer-secret'), false);
  assert.equal(await timingSafeEqual(null, 'x'), false);
  assert.equal(await timingSafeEqual('', ''), false);
});

test('headerSecret reads headers only', () => {
  const req = (headers) => ({ headers: new Headers(headers) });
  assert.equal(headerSecret(req({ 'x-webhook-secret': 'abc' })), 'abc');
  assert.equal(headerSecret(req({ authorization: 'Bearer abc' })), 'abc');
  assert.equal(headerSecret(req({})), null);
});
