import type { BillingPeriod } from '@/features/landing/content/pricing';

export type PaidPlan = 'STARTER' | 'PRO';

export interface FedapayOffer {
  plan: PaidPlan;
  period: BillingPeriod;
  usdCents: number;
  xof: number;
}

export interface PaymentItem {
  id: string;
  createdAt: string;
  plan: string;
  period: BillingPeriod;
  amount: number;
  currency: string;
  status: 'pending' | 'approved' | 'declined' | 'canceled';
  periodEnd: string | null;
}

/** GET /billing/status: subscription, Stripe offers, mobile money offers for the caller region, history. */
export interface BillingStatus {
  enabled: boolean;
  offers: Array<{ plan: PaidPlan; period: BillingPeriod }>;
  plan: string | null;
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  canManage: boolean;
  provider: 'stripe' | 'fedapay' | null;
  payments: PaymentItem[];
  fedapay: { eligible: boolean; country: string | null; currency: 'XOF' | null; offers: FedapayOffer[] };
}
