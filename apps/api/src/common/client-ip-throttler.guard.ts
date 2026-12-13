import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { clientIp } from '../modules/billing/client-ip';

/**
 * Rate limits keyed on the visitor, not on the nginx container that proxies every request
 * (req.ip is the proxy address since the API runs behind the webapp nginx).
 */
@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    return clientIp(req as Parameters<typeof clientIp>[0]) ?? req.ip;
  }
}
