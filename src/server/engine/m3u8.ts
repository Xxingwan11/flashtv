/** Pure m3u8 ad-segment filter. No I/O, no network. */

export interface M3u8FilterOptions {
  /** Drop segments whose host is in this list. Default: []. */
  adHosts?: string[];
  /** Max total seconds of a DISCONTINUITY-bounded burst treated as ads. Default: 16. */
  maxAdBurstSec?: number;
  /** Rewrite resolved #EXT-X-KEY URI (e.g. through /api/m3u8/key to avoid geo/CORS 444). */
  rewriteKeyUri?: (absUrl: string) => string;
  /** Rewrite resolved master-playlist variant URI (e.g. through /api/m3u8). */
  rewriteVariantUri?: (absUrl: string) => string;
  /** Rewrite resolved media segment URI (e.g. through /api/m3u8/seg). */
  rewriteSegmentUri?: (absUrl: string) => string;
}

const EXTINF_RE = /^#EXTINF:([0-9.]+)/;
const URI_ATTR_RE = /URI="([^"]+)"/;

function resolveOne(uri: string, base: string): string {
  const t = uri.trim();
  if (!t || t.startsWith("#")) return uri;
  try {
    return new URL(t, base).href;
  } catch {
    return uri;
  }
}

function hostOf(uri: string): string {
  try {
    return new URL(uri).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Resolve relative segment + KEY/MAP URIs against the playlist URL. */
function resolveUris(lines: string[], base: string, rewriteKeyUri?: (absUrl: string) => string): string[] {
  return lines.map((line) => {
    const t = line.trim();
    if (t === "" || t.startsWith("#EXT-X-STREAM-INF") || t.startsWith("#EXT-X-SESSION")) return line;
    if (t.startsWith("#") && t.includes('URI="')) {
      return line.replace(URI_ATTR_RE, (_m, u) => {
        const resolved = resolveOne(u as string, base);
        const out = t.startsWith("#EXT-X-KEY") && rewriteKeyUri ? rewriteKeyUri(resolved) : resolved;
        return `URI="${out}"`;
      });
    }
    if (!t.startsWith("#")) return resolveOne(line, base);
    return line;
  });
}

export function filterM3u8(content: string, baseUrl: string, opts: M3u8FilterOptions = {}): string {
  if (!content.includes("#EXTM3U")) return content;
  if (content.includes("#EXT-X-STREAM-INF")) {
    if (!opts.rewriteVariantUri) return content;
    const rw = opts.rewriteVariantUri;
    return content
      .split(/\r?\n/)
      .map((line) => {
        const t = line.trim();
        if (!t || t.startsWith("#")) return line;
        return rw(resolveOne(t, baseUrl));
      })
      .join("\n");
  }

  const adHosts = new Set((opts.adHosts ?? []).map((h) => h.toLowerCase()));
  const maxBurst = opts.maxAdBurstSec ?? 16;

  const raw = content.split(/\r?\n/);
  const lines = resolveUris(raw, baseUrl, opts.rewriteKeyUri);
  const drop = new Array<boolean>(lines.length).fill(false);

  const durationAt = (i: number): number => {
    const m = EXTINF_RE.exec(lines[i]?.trim() ?? "");
    return m ? Number(m[1]) : 0;
  };
  const segUriAt = (i: number): string => (lines[i + 1] ?? "").trim();

  // 1. Ad-host segments (+ orphaned leading DISCONTINUITY handled later).
  for (let i = 0; i < lines.length; i++) {
    if (!EXTINF_RE.test(lines[i]?.trim() ?? "")) continue;
    const h = hostOf(segUriAt(i));
    if (h && adHosts.has(h)) {
      drop[i] = true;
      drop[i + 1] = true;
    }
  }

  // 2. Short bursts between consecutive DISCONTINUITY markers.
  const discos: number[] = [];
  lines.forEach((l, i) => {
    if (l.trim() === "#EXT-X-DISCONTINUITY") discos.push(i);
  });
  const burstRanges: Array<[number, number]> = [];
  for (let d = 0; d < discos.length; d++) {
    const start = discos[d]!;
    const end = discos[d + 1] ?? lines.length;
    let total = 0;
    let count = 0;
    for (let i = start + 1; i < end; i++) {
      if (EXTINF_RE.test(lines[i]?.trim() ?? "")) {
        total += durationAt(i);
        count += 1;
      }
    }
    if (count > 0 && total > 0 && total <= maxBurst) burstRanges.push([start, end]);
  }
  // Tail burst after the last DISCONTINUITY is only ad-like when a burst
  // already closed before it (avoids eating a short legit tail).
  burstRanges.forEach(([start, end], idx) => {
    const isTail = end === lines.length;
    if (isTail && burstRanges.length === 1 && idx === 0) return;
    for (let i = start!; i < end!; i++) drop[i] = true;
  });

  // Safety fallback against over-aggressive ad filtering: never return an
  // empty playlist when the input actually had segments.
  const inputSegments = lines.filter((l) => EXTINF_RE.test(l.trim())).length;
  const keptSegments = lines.filter((_, i) => !drop[i] && EXTINF_RE.test(lines[i]!.trim())).length;
  if (inputSegments > 0 && keptSegments === 0) {
    return applySegmentRewrite(lines, opts.rewriteSegmentUri).join("\n");
  }

  // 3. Drop a DISCONTINUITY left dangling between two drops / at list edges.
  const kept = lines.filter((_, i) => !drop[i]);
  const out: string[] = [];
  for (let i = 0; i < kept.length; i++) {
    const t = (kept[i] ?? "").trim();
    if (t !== "#EXT-X-DISCONTINUITY") {
      out.push(kept[i]!);
      continue;
    }
    const prev = out.length === 0 ? "" : (out[out.length - 1] ?? "").trim();
    const next = (kept[i + 1] ?? "").trim();
    const prevIsBoundary = prev === "" || prev === "#EXTM3U" || prev.startsWith("#EXT-X-TARGET") ||
      prev.startsWith("#EXT-X-MEDIA-SEQUENCE") || prev === "#EXT-X-DISCONTINUITY" || prev.startsWith("#EXT-X-ENDLIST");
    if (prevIsBoundary || next === "" || next === "#EXT-X-DISCONTINUITY" || next.startsWith("#EXT-X-ENDLIST")) continue;
    out.push(kept[i]!);
  }
  return applySegmentRewrite(out, opts.rewriteSegmentUri).join("\n");
}

/** Rewrite non-comment media segment lines (already resolved to absolute URLs). */
function applySegmentRewrite(lines: string[], rw?: (absUrl: string) => string): string[] {
  if (!rw) return lines;
  return lines.map((line) => {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) return line;
    return rw(line);
  });
}
