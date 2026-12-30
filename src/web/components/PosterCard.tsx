import { useState } from "react";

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

export function PosterCard(p: Props) {
  const [loaded, setLoaded] = useState(false);
  const showImg = !!p.cover;
  return (
    <button
      type="button"
      onClick={p.onClick}
      className="group w-full shrink-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-xl"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-panel border border-white/[0.08]">
        {!loaded && <div className="absolute inset-0 bg-elev live-dot" aria-hidden />}
        {showImg && (
          <img
            src={p.cover}
            alt={p.title}
            loading="lazy"
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(true)}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
              loaded ? "opacity-100" : "opacity-0"
            } group-hover:scale-[1.03] transition-transform`}
          />
        )}
        {!showImg && (
          <div className="absolute inset-0 flex items-center justify-center px-2 text-center text-sm text-mute">
            {p.title}
          </div>
        )}
        {p.emby4k && (
          <span className="absolute left-1.5 top-1.5 rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-ink">
            4K Emby
          </span>
        )}
        {p.sourceCount !== undefined && p.sourceCount > 1 && (
          <span className="absolute right-1.5 top-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] text-paper border border-white/10">
            {p.sourceCount} 源
          </span>
        )}
        {p.remarks && (
          <span className="absolute bottom-1.5 left-1.5 max-w-[90%] truncate rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] text-paper">
            {p.remarks}
          </span>
        )}
        {p.progress !== undefined && p.progress > 0 && (
          <div className="absolute bottom-0 left-0 h-0.5 w-full bg-white/10">
            <div className="h-full bg-accent" style={{ width: `${Math.min(100, p.progress * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="mt-1.5 truncate text-[13px] text-paper">{p.title}</div>
      {p.year && <div className="text-[11px] text-mute">{p.year}</div>}
    </button>
  );
}
