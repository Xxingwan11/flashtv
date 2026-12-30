import { useEffect, useState } from "react";

interface Props {
  title: string;
  cover?: string;
  remarks?: string;
  year?: string;
  sourceCount?: number;
  emby4k?: boolean;
  progress?: number;
  onClick?: () => void;
}

/** Route douban hotlink-protected posters through the server image proxy. */
export function posterProxyUrl(raw?: string): string {
  if (!raw) return "";
  if (raw.startsWith("/api/img?")) return raw;
  try {
    const u = new URL(raw);
    if (u.hostname.toLowerCase().endsWith("doubanio.com")) {
      return `/api/img?url=${encodeURIComponent(raw)}`;
    }
    return raw;
  } catch {
    return raw;
  }
}

export function PosterCard(p: Props) {
  const [loaded, setLoaded] = useState(false);
  const [src, setSrc] = useState(() => posterProxyUrl(p.cover));
  const [dead, setDead] = useState(false);
  useEffect(() => {
    setSrc(posterProxyUrl(p.cover));
    setDead(false);
    setLoaded(false);
  }, [p.cover]);
  const showImg = !!src && !dead;
  const badge = p.emby4k ? "4K Emby" : (p.remarks ?? "");
  return (
    <button
      type="button"
      onClick={p.onClick}
      className="group w-full shrink-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 rounded-xl"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-[#141720] border border-white/[0.08] transition-transform duration-300 group-hover:scale-[1.03] group-hover:shadow-2xl group-hover:shadow-black/80">
        {!loaded && showImg && <div className="absolute inset-0 animate-pulse bg-[#1C202B]" aria-hidden />}
        {showImg && (
          <img
            src={src}
            alt={p.title}
            loading="lazy"
            onLoad={() => setLoaded(true)}
            onError={() => {
              const retry = p.cover ? `/api/img?url=${encodeURIComponent(p.cover)}` : "";
              if (retry && src !== retry) {
                setSrc(retry);
                return;
              }
              setDead(true);
              setLoaded(true);
            }}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        )}
        {!showImg && (
          <div className="absolute inset-0 flex items-center justify-center px-2 text-center text-sm text-[#94A3B8]">
            {p.title}
          </div>
        )}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-[linear-gradient(to_top,rgba(0,0,0,0.72),rgba(0,0,0,0))]"
          aria-hidden
        />
        {p.sourceCount !== undefined && p.sourceCount > 1 && (
          <span className="absolute left-1.5 top-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white border border-white/10">
            {p.sourceCount} 源
          </span>
        )}
        {badge ? (
          <span
            className={`absolute right-1.5 top-1.5 max-w-[70%] truncate rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
              p.emby4k
                ? "bg-[#F59E0B] text-[#0B0D12]"
                : "bg-black/70 text-white border border-white/10"
            }`}
          >
            {badge}
          </span>
        ) : p.year ? (
          <span className="absolute right-1.5 top-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] text-white border border-white/10">
            {p.year}
          </span>
        ) : null}
        {p.progress !== undefined && p.progress > 0 && (
          <div className="absolute bottom-0 left-0 h-[3px] w-full bg-white/10">
            <div className="h-full bg-[#F59E0B]" style={{ width: `${Math.min(100, p.progress * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="mt-1.5 truncate text-[13px] text-[#F8FAFC]">{p.title}</div>
      {p.year && <div className="text-[11px] text-[#94A3B8]">{p.year}</div>}
    </button>
  );
}

export function PosterSkeleton() {
  return (
    <div aria-hidden>
      <div className="aspect-[2/3] w-full animate-pulse rounded-xl border border-white/[0.08] bg-[#1C202B]" />
      <div className="mt-1.5 h-3 w-3/4 animate-pulse rounded bg-[#1C202B]" />
    </div>
  );
}
