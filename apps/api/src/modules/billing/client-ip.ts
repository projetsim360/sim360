/**
 * Public IP of the caller. The API runs behind the webapp nginx, which appends the peer address
 * to X-Forwarded-For. Entries on the left are whatever the client sent and can be forged, so the
 * visitor is the right-most public entry (private hops added by our own proxies are skipped).
 * Falls back to X-Real-IP, then the socket. Private and loopback addresses yield null.
 */
type RequestLike = {
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
};

const entries = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v.join(',') : (v ?? ''))
    .split(',')
    .map((s) => s.trim().replace(/^::ffff:/i, ''))
    .filter(Boolean);

export function clientIp(req: RequestLike): string | null {
  const forwarded = entries(req.headers['x-forwarded-for']).reverse().find(isPublic);
  if (forwarded) return forwarded;
  const ip = entries(req.headers['x-real-ip'])[0] ?? entries(req.socket?.remoteAddress)[0];
  return ip && isPublic(ip) ? ip : null;
}

function isPublic(ip: string): boolean {
  if (ip === '::1' || /^f[cd]/i.test(ip) || /^fe80:/i.test(ip)) return false;
  const v4 = ip.split('.').map(Number);
  if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return ip.includes(':');
  const [a, b] = v4;
  return !(a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127));
}
