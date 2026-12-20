import { isIP } from 'node:net';

export function releaseIdentity(env) {
  const origin = env.SL_RELEASE_ORIGIN || '';
  const key = env.SL_RELEASE_PUBLIC_KEY || '';
  const url = new URL(origin);
  if (url.protocol !== 'https:' || origin !== url.origin || !url.hostname.includes('.') ||
      isIP(url.hostname) || /(^|\.)(localhost|local)\.?$/i.test(url.hostname)) {
    throw new Error('SL_RELEASE_ORIGIN must be an HTTPS domain origin without path or trailing slash');
  }
  const bytes = Buffer.from(key, 'base64');
  if (bytes.length !== 32 || bytes.toString('base64') !== key || !bytes.some(Boolean) ||
      key === '90tntMnQIYPerKe7it+mJLOxU5i+dsZy4UZsj+/vny8=') {
    throw new Error('Set SL_RELEASE_PUBLIC_KEY to the provisioned 32-byte public key in Base64');
  }
  return { serverUrl: origin, publicKeyBase64: key };
}
