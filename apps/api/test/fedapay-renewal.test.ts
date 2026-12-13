import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { RenewalService } from '../src/modules/billing/renewal.service';

const DAY = 86400000;
const NOW = new Date('2027-01-20T08:00:00Z');

interface U {
  id: string;
  email: string;
  firstName: string;
  language: string | null;
  notifEmail: boolean;
  tenantId: string;
  plan: string | null;
  billingProvider: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: Date | null;
}

function user(over: Partial<U> = {}): U {
  return {
    id: 'u1',
    email: 'a@b.bj',
    firstName: 'Ama',
    language: 'fr',
    notifEmail: true,
    tenantId: 't1',
    plan: 'PRO',
    billingProvider: 'fedapay',
    subscriptionStatus: 'active',
    currentPeriodEnd: new Date(NOW.getTime() + 6 * DAY),
    ...over,
  };
}

function setup(users: U[], onClaim?: (users: U[]) => void) {
  const reminders: Array<{ userId: string; periodEnd: Date; stage: string }> = [];
  const mails: Array<{ to: string; stage: string; locale: string }> = [];
  const events: Array<{ type: string; receiverIds?: string[] }> = [];
  const prisma = {
    user: {
      findMany: async ({ where }: { where: { billingProvider: string; subscriptionStatus: { in: string[] } } }) =>
        users
          .filter((u) => u.billingProvider === where.billingProvider && u.subscriptionStatus && where.subscriptionStatus.in.includes(u.subscriptionStatus) && u.currentPeriodEnd)
          .map((u) => ({ ...u })),
      update: async ({ where, data }: { where: { id: string }; data: Partial<U> }) => Object.assign(users.find((u) => u.id === where.id)!, data),
      updateMany: async ({ where, data }: { where: { id: string; currentPeriodEnd: Date; subscriptionStatus: { in: string[] } }; data: Partial<U> }) => {
        const hit = users.filter(
          (u) => u.id === where.id && u.currentPeriodEnd?.getTime() === where.currentPeriodEnd.getTime() && !!u.subscriptionStatus && where.subscriptionStatus.in.includes(u.subscriptionStatus),
        );
        hit.forEach((u) => Object.assign(u, data));
        return { count: hit.length };
      },
    },
    subscriptionReminder: {
      create: async ({ data }: { data: { userId: string; periodEnd: Date; stage: string } }) => {
        if (reminders.some((r) => r.userId === data.userId && r.periodEnd.getTime() === data.periodEnd.getTime() && r.stage === data.stage)) {
          throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
        }
        reminders.push(data);
        onClaim?.(users);
        return data;
      },
    },
  };
  const mail = { sendSubscriptionReminder: async (i: { to: string; stage: string; locale: string }) => void mails.push(i) };
  const publisher = { publish: async (type: string, _a: string, _id: string, _d: unknown, ctx: { receiverIds?: string[] }) => (events.push({ type, receiverIds: ctx.receiverIds }), 'evt') };
  const config = { get: (k: string) => (k === 'app.appUrl' ? 'https://app.example.com' : undefined) };
  const svc = new RenewalService(prisma as never, mail as never, publisher as never, config as never);
  return { svc, reminders, mails, events, users };
}

test('J-7 reminder sent once', async () => {
  const { svc, mails, events } = setup([user()]);
  assert.deepEqual(await svc.runCycle(NOW), { reminded: 1, graced: 0, expired: 0 });
  assert.equal(mails[0].stage, 'J-7');
  assert.equal(mails[0].locale, 'fr');
  assert.equal(events[0].type, 'billing.renewal_due');
  assert.deepEqual(events[0].receiverIds, ['u1']);
  assert.deepEqual(await svc.runCycle(new Date(NOW.getTime() + 3600000)), { reminded: 0, graced: 0, expired: 0 });
  assert.equal(mails.length, 1);
});

test('J0 moves to grace and keeps the plan', async () => {
  const { svc, users } = setup([user({ currentPeriodEnd: new Date(NOW.getTime() - 3600000) })]);
  const r = await svc.runCycle(NOW);
  assert.equal(r.graced, 1);
  assert.equal(users[0].subscriptionStatus, 'past_due');
  assert.equal(users[0].plan, 'PRO');
});

test('J+3 expires and drops the plan', async () => {
  const { svc, users, events } = setup([user({ subscriptionStatus: 'past_due', currentPeriodEnd: new Date(NOW.getTime() - 3 * DAY) })]);
  const r = await svc.runCycle(NOW);
  assert.equal(r.expired, 1);
  assert.equal(users[0].subscriptionStatus, 'expired');
  assert.equal(users[0].plan, null);
  assert.equal(events[0].type, 'billing.subscription_expired');
});

test('cycle is idempotent and sends only the latest due stage', async () => {
  const { svc, reminders } = setup([user({ currentPeriodEnd: new Date(NOW.getTime() - 2 * DAY) })]);
  await svc.runCycle(NOW);
  await svc.runCycle(NOW);
  assert.deepEqual(reminders.map((r) => r.stage), ['J0']);
});

test('email respects notifEmail=false', async () => {
  const { svc, mails, reminders, events } = setup([user({ notifEmail: false, language: 'en' })]);
  await svc.runCycle(NOW);
  assert.equal(mails.length, 0);
  assert.equal(reminders.length, 1);
  assert.equal(events.length, 1);
});

test('english users get english mail', async () => {
  const { svc, mails } = setup([user({ language: 'en' })]);
  await svc.runCycle(NOW);
  assert.equal(mails[0].locale, 'en');
});

test('stripe users are ignored', async () => {
  const { svc, users, reminders } = setup([user({ billingProvider: 'stripe', currentPeriodEnd: new Date(NOW.getTime() - 5 * DAY) })]);
  await svc.runCycle(NOW);
  assert.equal(reminders.length, 0);
  assert.equal(users[0].subscriptionStatus, 'active');
});

test('nothing due means nothing sent', async () => {
  const { svc, reminders } = setup([user({ currentPeriodEnd: new Date(NOW.getTime() + 20 * DAY) })]);
  assert.deepEqual(await svc.runCycle(NOW), { reminded: 0, graced: 0, expired: 0 });
  assert.equal(reminders.length, 0);
});

test('a renewal paid while the cycle runs is never undone', async () => {
  // The webhook renews the user between the cycle's read and its write.
  const renew = (users: U[]) => Object.assign(users[0], { subscriptionStatus: 'active', currentPeriodEnd: new Date(NOW.getTime() + 27 * DAY) });
  const late = setup([user({ subscriptionStatus: 'past_due', currentPeriodEnd: new Date(NOW.getTime() - 3 * DAY) })], renew);
  assert.deepEqual(await late.svc.runCycle(NOW), { reminded: 0, graced: 0, expired: 0 });
  assert.equal(late.users[0].subscriptionStatus, 'active');
  assert.equal(late.users[0].plan, 'PRO');
  assert.equal(late.mails.length, 0);
  assert.equal(late.events.length, 0);

  const due = setup([user({ currentPeriodEnd: new Date(NOW.getTime() - 3600000) })], renew);
  await due.svc.runCycle(NOW);
  assert.equal(due.users[0].subscriptionStatus, 'active');
  assert.equal(due.mails.length, 0);
});
