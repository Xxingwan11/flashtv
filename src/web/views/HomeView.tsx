import { Flame, Heart, History, Search } from "lucide-react";
import { useState } from "react";
import { PosterCard } from "../components/PosterCard.js";
import type { FavoriteItem, VideoItem, WatchProgress } from "../lib/types.js";

interface Props {
  continueWatching: WatchProgress[];
  favorites: FavoriteItem[];
  discover?: VideoItem[];
  discoverLoading?: boolean;
  onSearch: (q: string) => void;
  onPlay: (source: string, videoId: string, title: string, cover: string) => void;
  onRemoveFavorite: (id: string) => void;
}

const DISCOVERY = ["科幻", "悬疑", "喜剧", "动作", "爱情", "纪录片", "动漫", "4K"];

export function HomeView(p: Props) {
  const [q, setQ] = useState("");
  const go = (): void => {
    if (q.trim()) p.onSearch(q.trim());
  };
  return (
    <div className="pt-6">
      <h1 className="text-xl font-semibold md:text-2xl">今晚看什么？</h1>
      <div className="mt-4 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && go()}
            placeholder="搜索影片、剧集…"
            className="w-full rounded-xl border border-white/[0.08] bg-panel py-3 pl-10 pr-4 text-sm placeholder:text-mute/60 focus:outline-none focus:border-accent/60"
          />
        </div>
        <button
          type="button"
          onClick={go}
          className="rounded-xl bg-accent px-5 text-sm font-semibold text-ink hover:bg-accent-h"
        >
          搜索
        </button>
      </div>

      <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto pb-1">
        {DISCOVERY.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => p.onSearch(tag)}
            className="shrink-0 rounded-full border border-white/[0.08] bg-panel px-4 py-1.5 text-xs text-mute hover:border-accent/50 hover:text-paper"
          >
            {tag}
          </button>
        ))}
      </div>

      <section className="mt-8">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-mute">
          <Flame className="h-4 w-4 text-accent" /> 热门推荐
        </h2>
        {p.discoverLoading ? (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i}>
                <div className="aspect-[2/3] w-full animate-pulse rounded-xl border border-white/[0.08] bg-elev" />
                <div className="mt-1.5 h-3 w-3/4 animate-pulse rounded bg-elev" />
              </div>
            ))}
          </div>
        ) : (p.discover ?? []).length === 0 ? (
          <p className="rounded-xl border border-white/[0.08] bg-panel px-4 py-6 text-center text-xs text-mute">
            暂无推荐，搜索你喜欢的影片吧
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
            {(p.discover ?? []).map((v) => (
              <PosterCard
                key={`${v.source}:${v.id}`}
                title={v.title}
                cover={v.cover}
                remarks={v.remarks}
                year={v.year}
                onClick={() => p.onPlay(v.source, v.id, v.title, v.cover)}
              />
            ))}
          </div>
        )}
      </section>

      {p.continueWatching.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-mute">
            <History className="h-4 w-4 text-accent" /> 继续观看
          </h2>
          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
            {p.continueWatching.slice(0, 12).map((w) => (
              <div key={w.key} className="w-28 shrink-0 md:w-32">
                <PosterCard
                  title={w.key}
                  progress={w.duration > 0 ? w.position / w.duration : 0}
                  onClick={() => p.onPlay(w.source, w.videoId, w.key, "")}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-8">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-mute">
          <Heart className="h-4 w-4 text-accent" /> 我的收藏
        </h2>
        {p.favorites.length === 0 ? (
          <p className="rounded-xl border border-white/[0.08] bg-panel px-4 py-6 text-center text-xs text-mute">
            还没有收藏，搜索到喜欢的影片后点击收藏吧
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
            {p.favorites.map((f) => (
              <div key={f.id} className="group relative">
                <PosterCard
                  title={f.title}
                  cover={f.cover}
                  onClick={() => p.onPlay(f.source, f.videoId, f.title, f.cover)}
                />
                <button
                  type="button"
                  aria-label="取消收藏"
                  onClick={() => p.onRemoveFavorite(f.id)}
                  className="absolute right-1.5 top-1.5 hidden rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] text-mute hover:text-paper group-hover:block"
                >
                  移除
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
