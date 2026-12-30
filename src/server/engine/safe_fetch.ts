import { isAllowedUntrustedUrl } from "../../shared/schema.js";

export const MAX_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_M3U8_BYTES = 1 * 1024 * 1024;
export const MAX_KEY_BYTES = 4096;
export const MAX_SEG_BYTES = 12 * 1024 * 1024;
export const MAX_IMG_BYTES = 5 * 1024 * 1024;

export class SafeFetchError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export type FetchFn = typeof fetch;

interface SafeFetchOpts {
  maxBytes: number;
  maxRedirects?: number;
  timeoutMs?: number;
  fetcher?: FetchFn;
  headers?: Record<string, string>;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Manual-redirect fetch with per-hop allowlist check and byte cap. */
export async function safeFetchBytes(
  url: string,
  opts: SafeFetchOpts,
): Promise<{ bytes: Uint8Array; finalUrl: string; contentType: string | null }> {
  const maxRedirects = opts.maxRedirects ?? 3;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const doFetch: FetchFn = opts.fetcher ?? fetch;
  let currentUrl = url;
  for (let hops = 0; ; hops++) {
    if (!isAllowedUntrustedUrl(currentUrl)) throw new SafeFetchError("blocked url", 403);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await doFetch(currentUrl, { redirect: "manual", signal: ctrl.signal, headers: opts.headers });
    } finally {
      clearTimeout(timer);
    }
    const loc = res.headers.get("location");
    if (REDIRECTS.has(res.status) && loc) {
      if (hops >= maxRedirects) throw new SafeFetchError("too many redirects", 508);
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    const len = res.headers.get("content-length");
    if (len !== null && Number(len) > opts.maxBytes) throw new SafeFetchError("response too large", 413);
    const contentType = res.headers.get("content-type");
    const reader = res.body?.getReader();
    if (!reader) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > opts.maxBytes) throw new SafeFetchError("response too large", 413);
      return { bytes: new Uint8Array(ab), finalUrl: currentUrl, contentType };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > opts.maxBytes) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        throw new SafeFetchError("response too large", 413);
      }
      chunks.push(value);
    }
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      buf.set(c, off);
      off += c.byteLength;
    }
    return { bytes: buf, finalUrl: currentUrl, contentType };
  }
}

export interface SafeFetchStreamResult {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  finalUrl: string;
}

/** Zero-buffer streaming fetch with the same SSRF allowlist + manual 3xx hop-by-hop check + Content-Length cap. */
export async function safeFetchStream(url: string, opts: SafeFetchOpts): Promise<SafeFetchStreamResult> {
  const maxRedirects = opts.maxRedirects ?? 3;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const doFetch: FetchFn = opts.fetcher ?? fetch;
  let currentUrl = url;
  for (let hops = 0; ; hops++) {
    if (!isAllowedUntrustedUrl(currentUrl)) throw new SafeFetchError("blocked url", 403);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await doFetch(currentUrl, { redirect: "manual", signal: ctrl.signal, headers: opts.headers });
    } finally {
      clearTimeout(timer);
    }
    const loc = res.headers.get("location");
    if (REDIRECTS.has(res.status) && loc) {
      if (hops >= maxRedirects) throw new SafeFetchError("too many redirects", 508);
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    const len = res.headers.get("content-length");
    if (len !== null && Number(len) > opts.maxBytes) throw new SafeFetchError("response too large", 413);
    const contentType = res.headers.get("content-type") ?? "video/mp2t";
    const body = res.body;
    if (!body) return { stream: new ReadableStream<Uint8Array>({ start(c) { c.close(); } }), contentType, finalUrl: currentUrl };
    let total = 0;
    const maxBytes = opts.maxBytes;
    const counted = body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          total += chunk.byteLength;
          if (total > maxBytes) {
            controller.error(new SafeFetchError("response too large", 413));
            return;
          }
          controller.enqueue(chunk);
        },
      }),
    );
    return { stream: counted as ReadableStream<Uint8Array>, contentType, finalUrl: currentUrl };
  }
}

export async function safeFetchText(
  url: string,
  opts: SafeFetchOpts,
): Promise<{ text: string; finalUrl: string }> {
  const { bytes, finalUrl } = await safeFetchBytes(url, opts);
  return { text: new TextDecoder().decode(bytes), finalUrl };
}
