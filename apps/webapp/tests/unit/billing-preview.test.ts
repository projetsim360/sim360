import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capturePreviewKey, previewHeaders } from '../../src/lib/billing-preview';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

test('the preview link key is kept and removed from the address bar', () => {
  const storage = memory();
  const cleaned = capturePreviewKey(new URL('https://simex-pro.com/en?apercu=abc123&utm=x#tarifs'), storage);
  assert.equal(cleaned, '/en?utm=x#tarifs');
  assert.deepEqual(previewHeaders(storage), { 'X-Billing-Preview': 'abc123' });
  // Later pages without the parameter keep the key.
  assert.equal(capturePreviewKey(new URL('https://simex-pro.com/settings'), storage), null);
  assert.deepEqual(previewHeaders(storage), { 'X-Billing-Preview': 'abc123' });
});

test('an empty apercu forgets the key; no key means no header', () => {
  const storage = memory();
  capturePreviewKey(new URL('https://simex-pro.com/?apercu=abc123'), storage);
  assert.equal(capturePreviewKey(new URL('https://simex-pro.com/?apercu='), storage), '/');
  assert.deepEqual(previewHeaders(storage), {});
  assert.deepEqual(previewHeaders(null), {});
});
