import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FedapayConfig } from './fedapay-config';

/** Lets tests provide a fake FedaPay client. */
export const FEDAPAY_CLIENT = Symbol('FEDAPAY_CLIENT');

/** The few FedaPay REST calls the subscription flow needs. */
export interface FedapayClient {
  createTransaction(input: {
    amount: number;
    description: string;
    callbackUrl: string;
    email: string;
    firstname: string;
    lastname: string;
  }): Promise<{ id: string }>;
  createToken(id: string): Promise<{ url: string }>;
  /** FedaPay reports the currency as a numeric id only, so it is not returned here. */
  getTransaction(id: string): Promise<{ id: string; status: string; amount: number }>;
}

const TIMEOUT_MS = 15_000;

interface FedapayTransaction {
  id: number | string;
  status: string;
  amount: number;
}

/** REST client (https://{sandbox-}api.fedapay.com/v1); responses wrap the resource in `v1/transaction`. */
export function createFedapayClient(config: FedapayConfig, fetchFn: typeof fetch = fetch): FedapayClient {
  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await fetchFn(`${config.apiBase}${path}`, {
      method,
      headers: { Authorization: `Bearer ${config.secretKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`FedaPay ${method} ${path} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  }
  const unwrap = (data: Record<string, unknown>) => (data['v1/transaction'] ?? data) as FedapayTransaction;

  return {
    async createTransaction(input) {
      const data = await call<Record<string, unknown>>('POST', '/transactions', {
        description: input.description,
        amount: input.amount,
        currency: { iso: 'XOF' },
        callback_url: input.callbackUrl,
        customer: { firstname: input.firstname, lastname: input.lastname, email: input.email },
      });
      return { id: String(unwrap(data).id) };
    },
    async createToken(id) {
      const data = await call<{ url: string }>('POST', `/transactions/${encodeURIComponent(id)}/token`);
      return { url: data.url };
    },
    async getTransaction(id) {
      const tx = unwrap(await call<Record<string, unknown>>('GET', `/transactions/${encodeURIComponent(id)}`));
      return { id: String(tx.id), status: tx.status, amount: Number(tx.amount) };
    },
  };
}

/**
 * Webhook signature, as in FedaPay's official library: header `X-FEDAPAY-SIGNATURE` is
 * `t=<unix seconds>,s=<hex>`, where hex is HMAC-SHA256 of `${t}.${rawBody}` with the endpoint
 * secret; deliveries older than the tolerance are refused.
 */
export function verifyFedapaySignature(rawBody: Buffer, header: string | undefined, secret: string, now: Date, toleranceSec = 300): boolean {
  if (!header) return false;
  let timestamp = -1;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=');
    if (k?.trim() === 't') timestamp = Number.parseInt(v ?? '', 10);
    if (k?.trim() === 's' && v) signatures.push(v.trim());
  }
  if (!Number.isFinite(timestamp) || timestamp < 0 || signatures.length === 0) return false;
  if (Math.abs(Math.floor(now.getTime() / 1000) - timestamp) > toleranceSec) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${timestamp}.${rawBody.toString('utf8')}`).digest('hex'));
  return signatures.some((s) => {
    const got = Buffer.from(s);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}
