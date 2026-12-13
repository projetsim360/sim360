/**
 * Public IP of the caller. The API runs behind the webapp nginx, which sets X-Real-IP and
 * X-Forwarded-For; the first forwarded address is the visitor. Private and loopback
 * addresses yield null (no geolocation possible).
 */
type RequestLike = {
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
};

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim() || null;

export function clientIp(req: RequestLike): string | null {
  const raw = first(req.headers['x-forwarded-for']) ?? first(req.headers['x-real-ip']) ?? req.socket?.remoteAddress ?? null;
  if (!raw) return null;
  const ip = raw.replace(/^::ffff:/i, '');
  return isPublic(ip) ? ip : null;
}

function isPublic(ip: string): boolean {
  if (ip === '::1' || /^f[cd]/i.test(ip) || /^fe80:/i.test(ip)) return false;
  const v4 = ip.split('.').map(Number);
  if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return ip.includes(':');
  const [a, b] = v4;
  return !(a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127));
}
