/**
 * Pure display rules of the subscription panel (no React), mirrored from the API rules in
 * apps/api/src/modules/billing/prepaid-rules.ts so the buttons never offer what the server refuses.
 */

export type SubscriptionState = 'active' | 'expiring' | 'grace' | 'expired' | 'none';
export type FedapayAction = 'renew' | 'upgrade' | 'resubscribe' | 'subscribe' | 'blocked';

const DAY_MS = 86_400_000;
/** "Expires soon" from this many days before the end, like the first reminder (J-7). */
export const EXPIRING_DAYS = 7;
const RANK: Record<string, number> = { STARTER: 1, PRO: 2 };

export function subscriptionState(sub: { status: string | null; end: string | null }, now: Date): SubscriptionState {
  if (sub.status === 'past_due') return 'grace';
  if (sub.status === 'expired' || sub.status === 'canceled') return 'expired';
  if (sub.status === 'active' || sub.status === 'trialing') {
    if (sub.end && new Date(sub.end).getTime() - now.getTime() <= EXPIRING_DAYS * DAY_MS) return 'expiring';
    return 'active';
  }
  return 'none';
}

/** What paying for `plan` by mobile money does, for the button label (see canBuy on the server). */
export function fedapayAction(current: { plan: string | null; status: string | null; provider: string | null }, plan: 'STARTER' | 'PRO'): FedapayAction {
  const live = current.provider === 'fedapay' && (current.status === 'active' || current.status === 'past_due');
  if (live && current.plan && RANK[current.plan]) {
    if (current.plan === plan) return 'renew';
    return RANK[plan] > RANK[current.plan] ? 'upgrade' : 'blocked';
  }
  if (current.provider === 'fedapay' && current.status === 'expired') return 'resubscribe';
  return 'subscribe';
}
