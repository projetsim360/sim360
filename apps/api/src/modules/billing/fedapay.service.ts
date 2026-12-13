import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFedapayConfig, type FedapayConfig } from './fedapay-config';
import { GeoService } from './geo.service';
import { regionFor, type RegionResponse } from './region';

/**
 * Prepaid subscriptions paid by mobile money through FedaPay (XOF), offered only to visitors
 * from eligible countries without VPN. Off until FEDAPAY_SECRET_KEY is set.
 */
@Injectable()
export class FedapayService {
  readonly config: FedapayConfig | null;

  constructor(
    configService: ConfigService,
    private readonly geo: GeoService,
  ) {
    this.config = readFedapayConfig(
      (key) => configService.get<string>(key),
      configService.get<string>('app.appUrl') ?? 'http://localhost:5173',
    );
  }

  async region(ip: string | null): Promise<RegionResponse> {
    if (!this.config) return regionFor(null, null);
    return regionFor(this.config, await this.geo.lookup(ip));
  }
}
