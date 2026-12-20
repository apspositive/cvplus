import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseIdentity } from './release-identity.mjs';

const env = { SL_RELEASE_ORIGIN: 'https://store.example.org', SL_RELEASE_PUBLIC_KEY: Buffer.alloc(32, 4).toString('base64') };
test('release metadata includes only the public identity', () => {
  assert.deepEqual(releaseIdentity({...env, OTHER: 'ignored'}), {
    serverUrl: env.SL_RELEASE_ORIGIN, publicKeyBase64: env.SL_RELEASE_PUBLIC_KEY
  });
});
test('reject incomplete or development release identity', () => {
  for (const origin of ['', 'http://example.org', 'https://127.0.0.1', 'https://localhost', 'https://example.org/path']) {
    assert.throws(() => releaseIdentity({...env, SL_RELEASE_ORIGIN: origin}));
  }
  for (const key of ['', 'bad', '90tntMnQIYPerKe7it+mJLOxU5i+dsZy4UZsj+/vny8=']) {
    assert.throws(() => releaseIdentity({...env, SL_RELEASE_PUBLIC_KEY: key}));
  }
});
