import { Loader2, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { PosterCard } from "../components/PosterCard.js";
import { streamSearch } from "../lib/api.js";
import type { VideoItem } from "../lib/types.js";

interface Props {
  query: string;
  onQueryChange: (q: string) => void;
  onPlay: (source: string, videoId: string, title: string, cover: string) => void;
}

interface Unified {
  key: string;
  title: string;
  cover: string;
  year: string;
  remarks: string;
  emby4k: boolean;
  hits: { source: string; id: string; sourceName: string; cover: string }[];
}

const norm = (s: string): string => s.toLowerCase().replace(/[\s:：\-_·.()（）【】\[\]]/g, "");

export function SearchView(p: Props) {
  const [input, setInput] = useState(p.query);
  const [items, setItems] = useState<VideoItem[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [sourceCount, setSourceCount] = useState(0);
  const [embySeen, setEmbySeen] = useState(false);
  const ctrlRef = useRef<AbortController | null>(null);

  const run = (kw: string): void => {
    const q = kw.trim();
    if (!q) return;
    ctrlRef.current?.abort();
    p.onQueryChange(q);
    setItems([]);
    setSourceCount(0);
    setEmbySeen(false);
    setStreaming(true);
    const seen = new Set<string>();
    ctrlRef.current = streamSearch(q, {
      onEvent: (ev) => {
        if (ev.items.length > 0) {
          if (ev.source) seen.add(ev.source);
          setSourceCount(seen.size);
          if (ev.source === "emby") setEmbySeen(true);
          setItems((prev) => [...prev, ...ev.items]);
        }
      },
      onDone: () => setStreaming(false),
      onError: () => setStreaming(false),
    });
  };

  useEffect(() => {
    setInput(p.query);
    if (p.query.trim()) run(p.query);
    return () => ctrlRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.query]);

  const unified = useMemo<Unified[]>(() => {
    const map = new Map<string, Unified>();
    for (const it of items) {
      const k = norm(it.title) || it.title;
      const u = map.get(k);
      if (u) {
        if (!u.hits.some((h) => h.source === it.source && h.id === it.id)) {
          u.hits.push({ source: it.source, id: it.id, sourceName: it.source, cover: it.cover });
        }
        if (it.cover && !u.cover) u.cover = it.cover;
        if (it.source === "emby") u.emby4k = true;
      } else {
        map.set(k, {
          key: k,
          title: it.title,
          cover: it.cover,
          year: it.year,
          remarks: it.remarks,
          emby4k: it.source === "emby",
          hits: [{ source: it.source, id: it.id, sourceName: it.source, cover: it.cover }],
        });
      }
    }
    return [...map.values()];
  }, [items]);

  return (
    <div className="pt-6">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && run(input)}
            placeholder="搜索影片、剧集…"
            className="w-full rounded-xl border border-white/[0.08] bg-panel py-3 pl-10 pr-4 text-sm placeholder:text-mute/60 focus:outline-none focus:border-accent/60"
          />
        </div>
        <button
          type="button"
          onClick={() => run(input)}
          className="rounded-xl bg-accent px-5 text-sm font-semibold text-ink hover:bg-accent-h"
        >
          搜索
        </button>
      </div>

      {p.query && (
        <div className="mt-3 flex items-center gap-2 text-xs">
          <span
            className={`flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-panel px-3 py-1.5 ${
              streaming ? "text-paper" : "text-mute"
            }`}
          >
            {streaming && <Loader2 className="live-dot h-3 w-3 text-accent" />}
            {!streaming && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
            {streaming ? "实时聚合中" : "聚合完成"}
            {sourceCount > 0 && ` · ${sourceCount} 源`}
            {embySeen && " · Emby 4K"}
          </span>
          <span className="text-mute">
            {unified.length > 0 ? `共 ${unified.length} 部` : streaming ? "正在搜索…" : "没有结果，换个关键词试试"}
          </span>
        </div>
      )}

      <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
        {unified.map((u) => {
          const first = u.hits[0];
          if (!first) return null;
          return (
            <PosterCard
              key={u.key}
              title={u.title}
              cover={u.cover}
              remarks={u.remarks}
              year={u.year}
              sourceCount={u.hits.length}
              emby4k={u.emby4k}
              onClick={() => p.onPlay(first.source, first.id, u.title, u.cover)}
            />
          );
        })}
      </div>
    </div>
  );
}
