import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api-client';

export interface RegionOffer {
  plan: 'STARTER' | 'PRO';
  period: 'monthly' | 'annual';
  usdCents: number;
  xof: number;
}

export interface BillingRegion {
  /** True only when mobile money payment is offered to this visitor (country + no VPN). */
  eligible: boolean;
  offers: RegionOffer[];
}

const NONE: BillingRegion = { eligible: false, offers: [] };
const BillingRegionContext = createContext<BillingRegion>(NONE);

/**
 * Whether the visitor may see and pay the price grid. Starts "not eligible" on purpose: the
 * prerendered HTML never contains prices, and the grid appears only after the API (ipinfo)
 * confirms an eligible country without VPN.
 */
export function BillingRegionProvider({ children }: { children: ReactNode }) {
  const [region, setRegion] = useState<BillingRegion>(NONE);

  useEffect(() => {
    let cancelled = false;
    api
      .get<BillingRegion>('/billing/region')
      .then((r) => !cancelled && setRegion(r?.eligible ? { eligible: true, offers: r.offers ?? [] } : NONE))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return <BillingRegionContext.Provider value={region}>{children}</BillingRegionContext.Provider>;
}

export function useBillingRegion(): BillingRegion {
  return useContext(BillingRegionContext);
}
