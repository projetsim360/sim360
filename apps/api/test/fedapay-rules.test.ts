import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fedapayOffers, isEligible, readFedapayConfig } from '../src/modules/billing/fedapay-config';
import { addPeriod, canBuy, dueStage, nextPeriod } from '../src/modules/billing/prepaid-rules';

const d = (s: string) => new Date(s);

test('fedapay is off without a secret key', () => {
  assert.equal(readFedapayConfig(() => undefined, 'x'), null);
  assert.equal(readFedapayConfig((k) => (k === 'FEDAPAY_SECRET_KEY' ? '  ' : undefined), 'x'), null);
});

test('config reads countries, env and XOF prices', () => {
  const env: Record<string, string> = { FEDAPAY_SECRET_KEY: 'sk', FEDAPAY_COUNTRIES: ' bj, ci ', FEDAPAY_PRICE_PRO_MONTHLY: '29000' };
  const c = readFedapayConfig((k) => env[k], 'https://app.example.com/')!;
  assert.deepEqual(c.countries, ['BJ', 'CI']);
  assert.equal(c.env, 'sandbox');
  assert.equal(c.apiBase, 'https://sandbox-api.fedapay.com/v1');
  assert.equal(c.appUrl, 'https://app.example.com');
  assert.deepEqual(fedapayOffers(c), [{ plan: 'PRO', period: 'monthly', usdCents: 4900, xof: 29000 }]);
  const live = readFedapayConfig((k) => ({ FEDAPAY_SECRET_KEY: 'sk', FEDAPAY_ENV: 'live' })[k], 'x')!;
  assert.deepEqual(live.countries, ['BJ', 'CI', 'TG', 'SN', 'NE']);
  assert.equal(live.apiBase, 'https://api.fedapay.com/v1');
});

test('annual offers charge ten months in USD', () => {
  const c = readFedapayConfig((k) => ({ FEDAPAY_SECRET_KEY: 'sk', FEDAPAY_PRICE_STARTER_ANNUAL: '115000' })[k], 'x')!;
  assert.deepEqual(fedapayOffers(c), [{ plan: 'STARTER', period: 'annual', usdCents: 19000, xof: 115000 }]);
});

test('eligibility', () => {
  const c = readFedapayConfig((k) => ({ FEDAPAY_SECRET_KEY: 'sk' })[k], 'x');
  assert.equal(isEligible(c, { country: 'BJ', anonymous: false }), true);
  assert.equal(isEligible(c, { country: 'BJ', anonymous: true }), false);
  assert.equal(isEligible(c, { country: 'CA', anonymous: false }), false);
  assert.equal(isEligible(c, null), false);
  assert.equal(isEligible(null, { country: 'BJ', anonymous: false }), false);
});

test('renewal in advance extends from the current end', () => {
  const p = nextPeriod({ now: d('2027-01-10T00:00:00Z'), currentPlan: 'PRO', currentEnd: d('2027-01-20T00:00:00Z'), status: 'active', plan: 'PRO', period: 'monthly' });
  assert.deepEqual(p, { start: d('2027-01-20T00:00:00Z'), end: d('2027-02-20T00:00:00Z') });
});

test('renewal during grace starts now', () => {
  const now = d('2027-01-10T00:00:00Z');
  const p = nextPeriod({ now, currentPlan: 'PRO', currentEnd: d('2027-01-08T00:00:00Z'), status: 'past_due', plan: 'PRO', period: 'monthly' });
  assert.deepEqual(p.start, now);
});

test('upgrade starts now', () => {
  const now = d('2027-01-10T00:00:00Z');
  const end = d('2027-01-20T00:00:00Z');
  const p = nextPeriod({ now, currentPlan: 'STARTER', currentEnd: end, status: 'active', plan: 'PRO', period: 'monthly' });
  assert.deepEqual(p.start, now);
  assert.equal(canBuy({ plan: 'STARTER', status: 'active', end }, 'PRO', now), 'upgrade');
  assert.equal(canBuy({ plan: 'PRO', status: 'active', end }, 'PRO', now), 'renew');
  assert.equal(canBuy({ plan: 'PRO', status: 'past_due', end }, 'STARTER', now), 'downgrade-blocked');
  assert.equal(canBuy({ plan: null, status: 'expired', end }, 'STARTER', now), 'new');
  assert.equal(canBuy({ plan: null, status: null, end: null }, 'PRO', now), 'new');
});

test('annual adds twelve months', () => {
  assert.deepEqual(addPeriod(d('2027-01-31T00:00:00Z'), 'monthly'), d('2027-02-28T00:00:00Z'));
  assert.deepEqual(addPeriod(d('2027-01-31T00:00:00Z'), 'annual'), d('2028-01-31T00:00:00Z'));
});

test('due stage', () => {
  const end = d('2027-01-20T00:00:00Z');
  assert.equal(dueStage(end, d('2027-01-12T00:00:00Z')), null);
  assert.equal(dueStage(end, d('2027-01-13T00:00:00Z')), 'J-7');
  assert.equal(dueStage(end, d('2027-01-19T12:00:00Z')), 'J-1');
  assert.equal(dueStage(end, d('2027-01-20T00:00:00Z')), 'J0');
  assert.equal(dueStage(end, d('2027-01-23T00:00:00Z')), 'J+3');
});
