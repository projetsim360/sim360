import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisCacheService } from '@sim360/core';
import type { GeoInfo } from './fedapay-config';

/** Lets tests provide a fake fetch. */
export const GEO_FETCH = Symbol('GEO_FETCH');

const CACHE_TTL_SECONDS = 24 * 60 * 60;
const TIMEOUT_MS = 3000;

interface IpinfoResponse {
  country?: string;
  privacy?: { vpn?: boolean; proxy?: boolean; tor?: boolean; relay?: boolean; hosting?: boolean };
}

type EnvReader = (key: string) => string | undefined;

/**
 * Country and anonymity (VPN, proxy, Tor, relay, hosting) of an IP through ipinfo.
 * Results are cached per IP for 24 h; any failure returns null (treated as not eligible).
 */
@Injectable()
export class GeoService {
  private readonly logger = new Logger(GeoService.name);
  private readonly token: string | null;
  private warnedNoPrivacy = false;

  constructor(
    @Inject(ConfigService) env: ConfigService | EnvReader,
    @Inject(RedisCacheService) private readonly cache: Pick<RedisCacheService, 'get' | 'set'>,
    @Optional() @Inject(GEO_FETCH) private readonly fetchFn: typeof fetch = fetch,
  ) {
    const read: EnvReader = typeof env === 'function' ? env : (k) => env.get<string>(k);
    this.token = read('IPINFO_TOKEN')?.trim() || null;
  }

  async lookup(ip: string | null): Promise<GeoInfo | null> {
    if (!ip || !this.token) return null;
    const key = `geo:${ip}`;
    const cached = await this.cache.get<GeoInfo>(key).catch(() => null);
    if (cached) return cached;
    try {
      const res = await this.fetchFn(`https://ipinfo.io/${encodeURIComponent(ip)}/json?token=${encodeURIComponent(this.token)}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`ipinfo ${res.status}`);
      const body = (await res.json()) as IpinfoResponse;
      if (!body.privacy && !this.warnedNoPrivacy) {
        this.warnedNoPrivacy = true;
        this.logger.warn('ipinfo returned no privacy data: VPN detection needs a plan with privacy detection');
      }
      const p = body.privacy ?? {};
      const info: GeoInfo = {
        country: body.country?.toUpperCase() ?? null,
        anonymous: !!(p.vpn || p.proxy || p.tor || p.relay || p.hosting),
      };
      await this.cache.set(key, info, CACHE_TTL_SECONDS).catch(() => undefined);
      return info;
    } catch (error) {
      this.logger.warn(`ipinfo lookup failed: ${String(error)}`);
      return null;
    }
  }
}
