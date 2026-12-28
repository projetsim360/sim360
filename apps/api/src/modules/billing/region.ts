import { fedapayOffers, isEligible, previewGranted, type FedapayConfig, type FedapayOffer, type GeoInfo } from './fedapay-config';

/** What the public site and the settings show about mobile money for the caller. */
export interface RegionResponse {
  eligible: boolean;
  country: string | null;
  currency: 'XOF' | null;
  offers: FedapayOffer[];
}

/** `previewKey`: key from the tester preview link, which opens the offers from any country. */
export function regionFor(config: FedapayConfig | null, geo: GeoInfo | null, previewKey?: string | null): RegionResponse {
  const eligible = isEligible(config, geo) || previewGranted(config, previewKey);
  return {
    eligible,
    country: geo?.country ?? null,
    currency: eligible ? 'XOF' : null,
    offers: eligible && config ? fedapayOffers(config) : [],
  };
}
