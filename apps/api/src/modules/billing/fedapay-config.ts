import { timingSafeEqual } from 'node:crypto';
import { BILLING_PERIODS, PAID_PLANS, type BillingPeriod, type PaidPlan } from './billing-config';

/**
 * FedaPay configuration and pure rules (no Nest, no network) so they can be unit-tested.
 *
 * Mobile money subscriptions for West Africa, charged in XOF. Off when FEDAPAY_SECRET_KEY is
 * empty. Prices are shown in USD and charged as fixed XOF amounts (no live exchange rate).
 */

export const DEFAULT_FEDAPAY_COUNTRIES = ['BJ', 'CI', 'TG', 'SN', 'NE'];

/** Displayed USD prices per month; annual billing charges 10 months, like the public grid. */
export const USD_MONTHLY_CENTS: Record<PaidPlan, number> = { STARTER: 1900, PRO: 4900 };
export const ANNUAL_MONTHS_CHARGED = 10;

export interface FedapayConfig {
  secretKey: string;
  webhookSecret: string | null;
  /** Secret of the tester preview link (?apercu=<key>): lifts the region rule. Null when off. */
  previewKey: string | null;
  env: 'sandbox' | 'live';
  apiBase: string;
  countries: string[];
  xof: Record<PaidPlan, Record<BillingPeriod, number | null>>;
  appUrl: string;
}

export interface FedapayOffer {
  plan: PaidPlan;
  period: BillingPeriod;
  usdCents: number;
  xof: number;
}

export interface GeoInfo {
  country: string | null;
  /** VPN, proxy, Tor, relay or hosting provider. */
  anonymous: boolean;
}

type EnvReader = (key: string) => string | undefined;

export function readFedapayConfig(env: EnvReader, appUrl: string): FedapayConfig | null {
  const secretKey = env('FEDAPAY_SECRET_KEY')?.trim();
  if (!secretKey) return null;
  const amount = (key: string) => {
    const n = Number.parseInt(env(key)?.trim() ?? '', 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const previewKey = env('FEDAPAY_PREVIEW_KEY')?.trim();
  const mode = env('FEDAPAY_ENV')?.trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
  const countries = (env('FEDAPAY_COUNTRIES') ?? '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  return {
    secretKey,
    webhookSecret: env('FEDAPAY_WEBHOOK_SECRET')?.trim() || null,
    previewKey: previewKey && previewKey.length >= PREVIEW_KEY_MIN_LENGTH ? previewKey : null,
    env: mode,
    apiBase: mode === 'live' ? 'https://api.fedapay.com/v1' : 'https://sandbox-api.fedapay.com/v1',
    countries: countries.length > 0 ? countries : DEFAULT_FEDAPAY_COUNTRIES,
    xof: {
      STARTER: { monthly: amount('FEDAPAY_PRICE_STARTER_MONTHLY'), annual: amount('FEDAPAY_PRICE_STARTER_ANNUAL') },
      PRO: { monthly: amount('FEDAPAY_PRICE_PRO_MONTHLY'), annual: amount('FEDAPAY_PRICE_PRO_ANNUAL') },
    },
    appUrl: appUrl.replace(/\/+$/, ''),
  };
}

/** Offers that have an XOF amount configured. */
export function fedapayOffers(config: FedapayConfig): FedapayOffer[] {
  return PAID_PLANS.flatMap((plan) =>
    BILLING_PERIODS.flatMap((period) => {
      const xof = config.xof[plan][period];
      if (!xof) return [];
      const months = period === 'annual' ? ANNUAL_MONTHS_CHARGED : 1;
      return [{ plan, period, usdCents: USD_MONTHLY_CENTS[plan] * months, xof }];
    }),
  );
}

/** Mobile money is offered to visitors from a configured country, not behind a VPN or proxy. */
export function isEligible(config: FedapayConfig | null, geo: GeoInfo | null): boolean {
  if (!config || !geo?.country || geo.anonymous) return false;
  return config.countries.includes(geo.country.toUpperCase());
}

/** Shorter keys are refused: the preview key is the only thing standing in for the region rule. */
export const PREVIEW_KEY_MIN_LENGTH = 16;

/** True when the caller sent the exact preview key (constant-time comparison). */
export function previewGranted(config: FedapayConfig | null, key: string | null | undefined): boolean {
  if (!config?.previewKey || !key) return false;
  const a = Buffer.from(key);
  const b = Buffer.from(config.previewKey);
  return a.length === b.length && timingSafeEqual(a, b);
}
