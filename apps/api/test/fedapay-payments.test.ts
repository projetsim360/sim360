import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { FedapayService } from '../src/modules/billing/fedapay.service';
import { verifyFedapaySignature, type FedapayClient } from '../src/modules/billing/fedapay.client';
import type { GeoInfo } from '../src/modules/billing/fedapay-config';

const ENV: Record<string, string> = {
  FEDAPAY_SECRET_KEY: 'sk_sandbox',
  FEDAPAY_WEBHOOK_SECRET: 'wh_sandbox_secret',
  FEDAPAY_PRICE_STARTER_MONTHLY: '11500',
  FEDAPAY_PRICE_PRO_MONTHLY: '29000',
  FEDAPAY_PREVIEW_KEY: 'k3y-0f-at-least-16-chars',
  'app.appUrl': 'https://app.example.com',
};
const configService = { get: (k: string) => ENV[k] };

interface FakeUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  plan: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: Date | null;
  billingProvider: string | null;
}
interface FakePayment {
  id: string;
  userId: string;
  providerRef: string;
  plan: string;
  period: string;
  amount: number;
  currency: string;
  status: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  country: string | null;
  provider: string;
}

function fakePrisma(users: FakeUser[]) {
  const payments: FakePayment[] = [];
  const match = (p: FakePayment, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => (p as never)[k] === v);
  const prisma = {
    payments,
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => users.find((u) => u.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Partial<FakeUser> }) => {
        const u = users.find((x) => x.id === where.id)!;
        Object.assign(u, data);
        return u;
      },
    },
    payment: {
      create: async ({ data }: { data: Omit<FakePayment, 'id' | 'periodStart' | 'periodEnd'> }) => {
        const p = { id: `pay_${payments.length + 1}`, periodStart: null, periodEnd: null, ...data } as FakePayment;
        payments.push(p);
        return p;
      },
      findUnique: async ({ where }: { where: { providerRef: string } }) => payments.find((p) => p.providerRef === where.providerRef) ?? null,
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<FakePayment> }) => {
        const hit = payments.filter((p) => match(p, where));
        hit.forEach((p) => Object.assign(p, data));
        return { count: hit.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<FakePayment> }) => {
        const p = payments.find((x) => x.id === where.id)!;
        Object.assign(p, data);
        return p;
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(prisma),
  };
  return prisma;
}

function fakeClient(tx: { status: string; amount: number }) {
  const created: Array<{ amount: number; callbackUrl: string; email: string }> = [];
  const client: FedapayClient = {
    createTransaction: async (input) => {
      created.push(input);
      return { id: '555' };
    },
    createToken: async (id) => ({ url: `https://process.fedapay.com/tok_${id}` }),
    getTransaction: async (id) => ({ id, status: tx.status, amount: tx.amount }),
  };
  return { client, created };
}

const geoFor = (info: GeoInfo | null) => ({ lookup: async () => info });
const BENIN: GeoInfo = { country: 'BJ', anonymous: false };

function user(over: Partial<FakeUser> = {}): FakeUser {
  return { id: 'u1', email: 'a@b.bj', firstName: 'Ama', lastName: 'K', plan: null, subscriptionStatus: null, currentPeriodEnd: null, billingProvider: null, ...over };
}

function setup(opts: { users?: FakeUser[]; geo?: GeoInfo | null; tx?: { status: string; amount: number } } = {}) {
  const users = opts.users ?? [user()];
  const prisma = fakePrisma(users);
  const { client, created } = fakeClient(opts.tx ?? { status: 'approved', amount: 29000 });
  const events: Array<{ type: string; receiverIds?: string[]; data: Record<string, unknown> }> = [];
  const publisher = { publish: async (type: string, _a: string, _id: string, data: Record<string, unknown>, ctx: { receiverIds?: string[] }) => (events.push({ type, data, receiverIds: ctx.receiverIds }), 'evt') };
  const svc = new FedapayService(configService as never, geoFor(opts.geo === undefined ? BENIN : opts.geo) as never, prisma as never, client, publisher as never);
  return { svc, prisma, users, created, events };
}

function signed(body: unknown, secret = 'wh_sandbox_secret', t = Math.floor(Date.now() / 1000)) {
  const raw = Buffer.from(JSON.stringify(body));
  const s = createHmac('sha256', secret).update(`${t}.${raw.toString('utf8')}`).digest('hex');
  return { raw, header: `t=${t},s=${s}` };
}
const event = (name: string, id = '555') => ({ name, entity: { id: Number(id), status: name.split('.')[1] } });

test('signature: valid accepted, tampered body, wrong secret and stale timestamp refused', () => {
  const now = new Date();
  const { raw, header } = signed({ a: 1 });
  assert.equal(verifyFedapaySignature(raw, header, 'wh_sandbox_secret', now), true);
  assert.equal(verifyFedapaySignature(Buffer.from('{"a":2}'), header, 'wh_sandbox_secret', now), false);
  assert.equal(verifyFedapaySignature(raw, header, 'other', now), false);
  const old = signed({ a: 1 }, 'wh_sandbox_secret', Math.floor(now.getTime() / 1000) - 600);
  assert.equal(verifyFedapaySignature(old.raw, old.header, 'wh_sandbox_secret', now), false);
  assert.equal(verifyFedapaySignature(raw, undefined, 'wh_sandbox_secret', now), false);
  assert.equal(verifyFedapaySignature(raw, 'garbage', 'wh_sandbox_secret', now), false);
});

test('checkout refused outside eligible region', async () => {
  const { svc } = setup({ geo: { country: 'CA', anonymous: false } });
  await assert.rejects(svc.checkout('u1', '1.2.3.4', 'PRO', 'monthly'), ForbiddenException);
});

test('an existing subscriber renews and sees offers from anywhere (travel, VPN, ipinfo down)', async () => {
  const end = new Date(Date.now() + 2 * 86400000);
  for (const geo of [{ country: 'CA', anonymous: false }, { country: 'BJ', anonymous: true }, null]) {
    for (const status of ['active', 'past_due', 'expired']) {
      const { svc, created } = setup({ geo, users: [user({ billingProvider: 'fedapay', subscriptionStatus: status, plan: status === 'expired' ? null : 'PRO', currentPeriodEnd: end })] });
      assert.equal((await svc.checkout('u1', '1.2.3.4', 'PRO', 'monthly')).url, 'https://process.fedapay.com/tok_555');
      assert.equal(created.length, 1);
      const region = await svc.regionForUser('u1', '1.2.3.4');
      assert.equal(region.eligible, true);
      assert.equal(region.offers.length > 0, true);
    }
  }
});

test('a tester with the preview link pays from Canada; a wrong key is refused', async () => {
  const { svc, created } = setup({ geo: { country: 'CA', anonymous: false } });
  await assert.rejects(svc.checkout('u1', '1.2.3.4', 'PRO', 'monthly', 'wrong-key'), ForbiddenException);
  assert.equal((await svc.checkout('u1', '1.2.3.4', 'PRO', 'monthly', 'k3y-0f-at-least-16-chars')).url, 'https://process.fedapay.com/tok_555');
  assert.equal(created.length, 1);
  assert.equal((await svc.regionForUser('u1', '1.2.3.4', 'k3y-0f-at-least-16-chars')).eligible, true);
});

test('a newcomer outside the region still sees no offers', async () => {
  const { svc } = setup({ geo: { country: 'CA', anonymous: false } });
  const region = await svc.regionForUser('u1', '1.2.3.4');
  assert.equal(region.eligible, false);
  assert.deepEqual(region.offers, []);
});

test('checkout refused when stripe is live', async () => {
  const { svc } = setup({ users: [user({ billingProvider: 'stripe', subscriptionStatus: 'active', plan: 'PRO' })] });
  await assert.rejects(svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly'), ConflictException);
});

test('checkout refuses a downgrade while PRO is live', async () => {
  const end = new Date(Date.now() + 10 * 86400000);
  const { svc } = setup({ users: [user({ billingProvider: 'fedapay', subscriptionStatus: 'active', plan: 'PRO', currentPeriodEnd: end })] });
  await assert.rejects(svc.checkout('u1', '41.1.2.3', 'STARTER', 'monthly'), ConflictException);
});

test('checkout refuses an offer without XOF amount', async () => {
  const { svc } = setup();
  await assert.rejects(svc.checkout('u1', '41.1.2.3', 'PRO', 'annual'), BadRequestException);
});

test('checkout creates a pending payment and returns the FedaPay URL', async () => {
  const { svc, prisma, created } = setup();
  const r = await svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly');
  assert.equal(r.url, 'https://process.fedapay.com/tok_555');
  assert.equal(created[0].amount, 29000);
  assert.equal(created[0].callbackUrl, 'https://app.example.com/settings?checkout=fedapay#billing');
  const p = prisma.payments[0];
  assert.equal(p.status, 'pending');
  assert.equal(p.amount, 29000);
  assert.equal(p.currency, 'XOF');
  assert.equal(p.country, 'BJ');
  assert.equal(p.providerRef, '555');
  assert.equal(p.provider, 'fedapay');
});

test('approved webhook grants the plan for one month', async () => {
  const { svc, users, prisma } = setup();
  await svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly');
  const before = Date.now();
  const { raw, header } = signed(event('transaction.approved'));
  const r = await svc.handleWebhook(raw, header);
  assert.deepEqual(r, { received: true });
  const u = users[0];
  assert.equal(u.plan, 'PRO');
  assert.equal(u.subscriptionStatus, 'active');
  assert.equal(u.billingProvider, 'fedapay');
  const end = u.currentPeriodEnd!;
  const expected = new Date(before);
  expected.setUTCMonth(expected.getUTCMonth() + 1);
  assert.ok(Math.abs(end.getTime() - expected.getTime()) < 5000);
  assert.equal(prisma.payments[0].status, 'approved');
  assert.deepEqual(prisma.payments[0].periodEnd, end);
});

test('approved payment notifies the user', async () => {
  const { svc, events } = setup();
  await svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly');
  const { raw, header } = signed(event('transaction.approved'));
  await svc.handleWebhook(raw, header);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'billing.payment_approved');
  assert.deepEqual(events[0].receiverIds, ['u1']);
  assert.equal(events[0].data.planLabel, 'Professionnel');
});

test('history lists the user payments, newest first', async () => {
  const { svc, prisma } = setup();
  await svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly');
  (prisma as unknown as { payment: { findMany: unknown } }).payment.findMany = async () => prisma.payments.slice().reverse();
  const h = await svc.history('u1');
  assert.equal(h.length, 1);
  assert.equal(h[0].amount, 29000);
  assert.equal(h[0].currency, 'XOF');
  assert.equal(h[0].status, 'pending');
});

test('approved webhook applied once', async () => {
  const { svc, users } = setup();
  await svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly');
  const { raw, header } = signed(event('transaction.approved'));
  await svc.handleWebhook(raw, header);
  const end = users[0].currentPeriodEnd;
  const again = await svc.handleWebhook(raw, header);
  assert.equal(again.duplicate, true);
  assert.deepEqual(users[0].currentPeriodEnd, end);
});

test('amount mismatch is refused', async () => {
  const { svc, users, prisma } = setup({ tx: { status: 'approved', amount: 100 } });
  await svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly');
  const { raw, header } = signed(event('transaction.approved'));
  await assert.rejects(svc.handleWebhook(raw, header), BadRequestException);
  assert.equal(prisma.payments[0].status, 'pending');
  assert.equal(users[0].plan, null);
});

test('approved event not confirmed by FedaPay is ignored', async () => {
  const { svc, users } = setup({ tx: { status: 'pending', amount: 29000 } });
  await svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly');
  const { raw, header } = signed(event('transaction.approved'));
  const r = await svc.handleWebhook(raw, header);
  assert.ok(r.ignored);
  assert.equal(users[0].plan, null);
});

test('declined webhook marks the payment declined and leaves the plan', async () => {
  const { svc, users, prisma } = setup();
  await svc.checkout('u1', '41.1.2.3', 'PRO', 'monthly');
  const { raw, header } = signed(event('transaction.declined'));
  await svc.handleWebhook(raw, header);
  assert.equal(prisma.payments[0].status, 'declined');
  assert.equal(users[0].plan, null);
});

test('bad signature is rejected', async () => {
  const { svc } = setup();
  const { raw } = signed(event('transaction.approved'));
  await assert.rejects(svc.handleWebhook(raw, 't=1,s=deadbeef'), BadRequestException);
});
