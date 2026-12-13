import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClientIpThrottlerGuard } from '../src/common/client-ip-throttler.guard';

test('rate limits are counted per visitor, not per proxy', async () => {
  const tracker = (req: object) => (ClientIpThrottlerGuard.prototype as unknown as { getTracker(r: object): Promise<string> }).getTracker(req);
  const behindNginx = (visitor: string) => ({ ip: '10.0.0.2', headers: { 'x-forwarded-for': visitor, 'x-real-ip': visitor } });
  assert.equal(await tracker(behindNginx('41.1.2.3')), '41.1.2.3');
  assert.notEqual(await tracker(behindNginx('41.1.2.3')), await tracker(behindNginx('24.48.0.1')));
  assert.equal(await tracker({ ip: '127.0.0.1', headers: {} }), '127.0.0.1');
});
