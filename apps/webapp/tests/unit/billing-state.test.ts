import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fedapayAction, subscriptionState } from '../../src/pages/settings/components/billing-state';

const NOW = new Date('2027-01-10T12:00:00Z');
const inDays = (d: number) => new Date(NOW.getTime() + d * 86400000).toISOString();

test('subscription state follows status and days left', () => {
  assert.equal(subscriptionState({ status: 'active', end: inDays(20) }, NOW), 'active');
  assert.equal(subscriptionState({ status: 'active', end: inDays(3) }, NOW), 'expiring');
  assert.equal(subscriptionState({ status: 'active', end: inDays(7) }, NOW), 'expiring');
  assert.equal(subscriptionState({ status: 'past_due', end: inDays(-1) }, NOW), 'grace');
  assert.equal(subscriptionState({ status: 'expired', end: inDays(-5) }, NOW), 'expired');
  assert.equal(subscriptionState({ status: null, end: null }, NOW), 'none');
});

test('button action mirrors the server rules', () => {
  const pro = { plan: 'PRO', status: 'active', provider: 'fedapay' };
  assert.equal(fedapayAction(pro, 'PRO'), 'renew');
  assert.equal(fedapayAction(pro, 'STARTER'), 'blocked');
  assert.equal(fedapayAction({ plan: 'STARTER', status: 'past_due', provider: 'fedapay' }, 'PRO'), 'upgrade');
  assert.equal(fedapayAction({ plan: 'STARTER', status: 'past_due', provider: 'fedapay' }, 'STARTER'), 'renew');
  assert.equal(fedapayAction({ plan: null, status: 'expired', provider: 'fedapay' }, 'STARTER'), 'resubscribe');
  assert.equal(fedapayAction({ plan: null, status: null, provider: null }, 'PRO'), 'subscribe');
  assert.equal(fedapayAction({ plan: 'ENTERPRISE', status: null, provider: null }, 'PRO'), 'subscribe');
});
