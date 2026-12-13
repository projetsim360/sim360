import type { BillingPeriod, PaidPlan } from './billing-config';

/**
 * Prepaid subscription rules (mobile money has no automatic debit): each approved payment
 * buys a period; reminders run before the end, then a grace period, then expiry.
 */

export const GRACE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ReminderStage = 'J-7' | 'J-1' | 'J0' | 'J+3';

/** Statuses during which the plan is still granted. */
const LIVE = new Set(['active', 'past_due']);
const RANK: Record<PaidPlan, number> = { STARTER: 1, PRO: 2 };

/** Adds one calendar month or twelve (UTC), clamped to the last day of the target month. */
export function addPeriod(from: Date, period: BillingPeriod): Date {
  const months = period === 'annual' ? 12 : 1;
  const y = from.getUTCFullYear();
  const m = from.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(y, m, Math.min(from.getUTCDate(), lastDay), from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds(), from.getUTCMilliseconds()),
  );
}

/**
 * Period bought by a payment. Renewing the same plan while active continues from the current
 * end (nothing is lost by paying early); an upgrade, a renewal in grace or a new subscription
 * starts now.
 */
export function nextPeriod(input: {
  now: Date;
  currentPlan: PaidPlan | null;
  currentEnd: Date | null;
  status: string | null;
  plan: PaidPlan;
  period: BillingPeriod;
}): { start: Date; end: Date } {
  const { now, currentPlan, currentEnd, status, plan, period } = input;
  const continues = currentPlan === plan && status === 'active' && !!currentEnd && currentEnd > now;
  const start = continues ? currentEnd : now;
  return { start, end: addPeriod(start, period) };
}

/** What buying `plan` means for the current subscription. */
export function canBuy(
  current: { plan: PaidPlan | null; status: string | null; end: Date | null },
  plan: PaidPlan,
  _now: Date,
): 'renew' | 'upgrade' | 'new' | 'downgrade-blocked' {
  if (!current.plan || !current.status || !LIVE.has(current.status)) return 'new';
  if (current.plan === plan) return 'renew';
  return RANK[plan] > RANK[current.plan] ? 'upgrade' : 'downgrade-blocked';
}

/** Latest reminder stage whose time has come for a period ending at `end`, or null. */
export function dueStage(end: Date, now: Date): ReminderStage | null {
  const t = now.getTime();
  const e = end.getTime();
  if (t >= e + GRACE_DAYS * DAY_MS) return 'J+3';
  if (t >= e) return 'J0';
  if (t >= e - DAY_MS) return 'J-1';
  if (t >= e - 7 * DAY_MS) return 'J-7';
  return null;
}
