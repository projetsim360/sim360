/**
 * Tester preview link for mobile money billing: `?apercu=<key>` on any page. The key is kept in
 * localStorage and sent to the API, which lifts the region rule only when it matches
 * FEDAPAY_PREVIEW_KEY. `?apercu=` (empty) forgets it.
 */

type KeyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const PARAM = 'apercu';
const STORAGE_KEY = 'sim360_billing_preview';
export const PREVIEW_HEADER = 'X-Billing-Preview';

/** Stores the key found in the URL. Returns the address without the parameter, or null if absent. */
export function capturePreviewKey(url: URL, storage: KeyStorage | null): string | null {
  if (!url.searchParams.has(PARAM)) return null;
  const key = url.searchParams.get(PARAM)?.trim() ?? '';
  if (key) storage?.setItem(STORAGE_KEY, key);
  else storage?.removeItem(STORAGE_KEY);
  url.searchParams.delete(PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function previewHeaders(storage: KeyStorage | null): Record<string, string> {
  const key = storage?.getItem(STORAGE_KEY);
  return key ? { [PREVIEW_HEADER]: key } : {};
}

/** Browser only: capture the key from the current address and clean the address bar. */
export function captureFromLocation(): void {
  if (typeof window === 'undefined') return;
  try {
    const cleaned = capturePreviewKey(new URL(window.location.href), window.localStorage);
    if (cleaned !== null) window.history.replaceState(window.history.state, '', cleaned);
  } catch {
    // localStorage blocked (private mode): the link simply has no effect.
  }
}

/** Browser only: header for API calls, empty when no key is kept. */
export function storedPreviewHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    return previewHeaders(window.localStorage);
  } catch {
    return {};
  }
}
