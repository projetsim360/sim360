import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientIp } from '../src/modules/billing/client-ip';
import { GeoService } from '../src/modules/billing/geo.service';
import { regionFor } from '../src/modules/billing/region';
import { readFedapayConfig } from '../src/modules/billing/fedapay-config';

const ENV: Record<string, string> = {
  FEDAPAY_SECRET_KEY: 'sk_sandbox',
  FEDAPAY_PRICE_STARTER_MONTHLY: '11500',
  FEDAPAY_PRICE_STARTER_ANNUAL: '115000',
  FEDAPAY_PRICE_PRO_MONTHLY: '29000',
  FEDAPAY_PRICE_PRO_ANNUAL: '290000',
  IPINFO_TOKEN: 'tok',
};
const config = readFedapayConfig((k) => ENV[k], 'https://app.example.com')!;
const NO_PRIVACY = { vpn: false, proxy: false, tor: false, relay: false, hosting: false };

function fakeCache() {
  const store = new Map<string, unknown>();
  const sets: string[] = [];
  return {
    sets,
    async get<T>(k: string) {
      return (store.get(k) as T) ?? null;
    },
    async set(k: string, v: unknown) {
      sets.push(k);
      store.set(k, v);
    },
  };
}

function geo(body: unknown, opts: { fail?: boolean } = {}) {
  let calls = 0;
  const fetchFn = (async () => {
    calls++;
    if (opts.fail) throw new Error('network down');
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const cache = fakeCache();
  const service = new GeoService((k) => ENV[k], cache as never, fetchFn);
  return { service, cache, calls: () => calls };
}

test('clientIp ignores forwarded addresses the client wrote itself', () => {
  // nginx appends the real peer to whatever the client sent: only the right end is trustworthy.
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '41.1.2.3, 24.48.0.1' } }), '24.48.0.1');
  // An edge proxy in front of nginx adds a private hop on the right: skip it.
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '41.1.2.3, 24.48.0.1, 10.0.0.5' } }), '24.48.0.1');
});

test('clientIp reads the visitor address', () => {
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '41.1.2.3, 10.0.0.1' } }), '41.1.2.3');
  assert.equal(clientIp({ headers: { 'x-real-ip': '::ffff:41.1.2.3' } }), '41.1.2.3');
  assert.equal(clientIp({ headers: {}, socket: { remoteAddress: '::ffff:41.1.2.3' } }), '41.1.2.3');
  assert.equal(clientIp({ headers: { 'x-real-ip': '127.0.0.1' } }), null);
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '10.0.0.5' } }), null);
  assert.equal(clientIp({ headers: {} }), null);
});

test('region is eligible for a Benin IP without VPN', async () => {
  const { service } = geo({ ip: '41.1.2.3', country: 'BJ', privacy: NO_PRIVACY });
  const r = await regionFor(config, await service.lookup('41.1.2.3'));
  assert.equal(r.eligible, true);
  assert.equal(r.country, 'BJ');
  assert.equal(r.currency, 'XOF');
  assert.equal(r.offers.length, 4);
});

test('VPN is not eligible', async () => {
  const { service } = geo({ ip: '41.1.2.3', country: 'BJ', privacy: { ...NO_PRIVACY, vpn: true } });
  const r = await regionFor(config, await service.lookup('41.1.2.3'));
  assert.equal(r.eligible, false);
  assert.deepEqual(r.offers, []);
  assert.equal(r.currency, null);
});

test('ipinfo failure is not eligible and not cached', async () => {
  const { service, cache } = geo({}, { fail: true });
  const info = await service.lookup('41.1.2.3');
  assert.equal(info, null);
  assert.equal(regionFor(config, info).eligible, false);
  assert.deepEqual(cache.sets, []);
});

test('lookup is cached per IP', async () => {
  const { service, calls } = geo({ ip: '41.1.2.3', country: 'CI', privacy: NO_PRIVACY });
  await service.lookup('41.1.2.3');
  const again = await service.lookup('41.1.2.3');
  assert.equal(calls(), 1);
  assert.deepEqual(again, { country: 'CI', anonymous: false });
});

test('no IP or no token means no lookup', async () => {
  const { service, calls } = geo({ country: 'BJ' });
  assert.equal(await service.lookup(null), null);
  const noToken = new GeoService(() => undefined, fakeCache() as never, (async () => new Response('{}')) as typeof fetch);
  assert.equal(await noToken.lookup('41.1.2.3'), null);
  assert.equal(calls(), 0);
});

test('preview link: the exact key opens the offers anywhere, anything else does not', () => {
  const KEY = 'k3y-0f-at-least-16-chars';
  const config = readFedapayConfig((k) => ({ ...ENV, FEDAPAY_PREVIEW_KEY: KEY })[k], 'https://app.example.com')!;
  const canada = { country: 'CA', anonymous: false };
  const open = regionFor(config, canada, KEY);
  assert.equal(open.eligible, true);
  assert.equal(open.currency, 'XOF');
  assert.equal(open.offers.length > 0, true);
  assert.equal(regionFor(config, null, KEY).eligible, true);
  for (const wrong of [undefined, '', 'nope', KEY.slice(0, -1), KEY + 'x']) assert.equal(regionFor(config, canada, wrong).eligible, false);
});

test('preview link is off without a key, or with a key too short to be secret', () => {
  for (const key of [undefined, 'short']) {
    const config = readFedapayConfig((k) => ({ ...ENV, ...(key ? { FEDAPAY_PREVIEW_KEY: key } : {}) })[k], 'https://app.example.com')!;
    assert.equal(config.previewKey, null);
    assert.equal(regionFor(config, { country: 'CA', anonymous: false }, key).eligible, false);
  }
});
