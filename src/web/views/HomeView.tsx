import { Flame, Heart, History, Play, Plus, Sparkles, Tv } from "lucide-react";
import { useEffect, useState } from "react";
import { PosterCard, PosterSkeleton, posterProxyUrl } from "../components/PosterCard.js";
import type { FavoriteItem, VideoItem, WatchProgress } from "../lib/types.js";

export type HomeCategory = "all" | "movies" | "series" | "anime";

interface Props {
  continueWatching: WatchProgress[];
  favorites: FavoriteItem[];
  discover?: VideoItem[];
  movies?: VideoItem[];
  series?: VideoItem[];
  anime?: VideoItem[];
  hero?: VideoItem | null;
  discoverLoading?: boolean;
  initialCategory?: HomeCategory;
  onSearch: (q: string) => void;
  onPlay: (source: string, videoId: string, title: string, cover: string) => void;
  onFavorite: (source: string, videoId: string, title: string, cover: string) => void;
  onRemoveFavorite: (id: string) => void;
}

const CATEGORY_TABS: { id: HomeCategory; label: string }[] = [
  { id: "all", label: "推荐" },
  { id: "movies", label: "电影" },
  { id: "series", label: "剧集" },
  { id: "anime", label: "动漫" },
];

function Rail({
  title,
  icon,
  items,
  onPlay,
}: {
  title: string;
  icon: React.ReactNode;
  items: VideoItem[];
  onPlay: Props["onPlay"];
}) {
  if (items.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2 px-4 text-sm font-semibold text-[#F8FAFC] md:px-10">
        <span className="text-[#F59E0B]">{icon}</span> {title}
      </h2>
      <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-1 md:px-10">
        {items.slice(0, 18).map((v) => (
          <div key={`${v.source}:${v.id}`} className="w-28 shrink-0 sm:w-32 md:w-36">
            <PosterCard
              title={v.title}
              cover={v.cover}
              remarks={v.remarks}
              year={v.year}
              onClick={() => onPlay(v.source, v.id, v.title, v.cover)}
            />
          </div>
        ))}
      </div>
    </section>
  );
}

function Wall({ items, onPlay }: { items: VideoItem[]; onPlay: Props["onPlay"] }) {
  if (items.length === 0) {
    return (
      <p className="rounded-xl border border-white/[0.08] bg-[#141720] px-4 py-10 text-center text-xs text-[#94A3B8]">
        该分类暂无内容，看看其他推荐吧
      </p>
    );
  }
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8">
      {items.map((v) => (
        <PosterCard
          key={`${v.source}:${v.id}`}
          title={v.title}
          cover={v.cover}
          remarks={v.remarks}
          year={v.year}
          onClick={() => onPlay(v.source, v.id, v.title, v.cover)}
        />
      ))}
    </div>
  );
}

function LoadingRows() {
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8">
      {Array.from({ length: 12 }).map((_, i) => (
        <PosterSkeleton key={i} />
      ))}
    </div>
  );
}

export function HomeView(p: Props) {
  const [category, setCategory] = useState<HomeCategory>(p.initialCategory ?? "all");
  useEffect(() => {
    if (p.initialCategory) setCategory(p.initialCategory);
  }, [p.initialCategory]);

  const discover = p.discover ?? [];
  const hero = p.hero ?? discover.find((v) => v.cover) ?? null;
  const heroBlurb = hero?.blurb ?? hero?.desc ?? "";
  const [heroSrc, setHeroSrc] = useState(() => posterProxyUrl(hero?.cover));
  useEffect(() => {
    setHeroSrc(posterProxyUrl(hero?.cover));
  }, [hero?.cover]);

  return (
    <div>
      {category === "all" && hero && (
        <section className="relative min-h-[380px] w-full overflow-hidden md:h-[500px]">
          {heroSrc && (
            <img
              src={heroSrc}
              alt=""
              aria-hidden
              className="absolute inset-0 h-full w-full object-cover object-center"
              onError={() => {
                const retry = hero.cover ? `/api/img?url=${encodeURIComponent(hero.cover)}` : "";
                if (retry && heroSrc !== retry) setHeroSrc(retry);
                else setHeroSrc("");
              }}
            />
          )}
          <div
            className="absolute inset-0 bg-[linear-gradient(to_top,#0B0D12_4%,rgba(11,13,18,0.55)_45%,rgba(11,13,18,0.05)_100%)]"
            aria-hidden
          />
          <div
            className="absolute inset-0 bg-[linear-gradient(to_right,rgba(11,13,18,0.92)_0%,rgba(11,13,18,0.45)_45%,rgba(11,13,18,0)_75%)]"
            aria-hidden
          />
          <div className="relative mx-auto flex h-full w-full max-w-[1440px] flex-col justify-end px-4 pb-10 pt-24 md:justify-center md:px-10 md:pb-0">
            <div className="max-w-xl">
              <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px]">
                {[hero.year, hero.remarks, hero.source].filter(Boolean).map((t) => (
                  <span
                    key={t}
                    className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 font-medium text-white backdrop-blur-md"
                  >
                    {t}
                  </span>
                ))}
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-white sm:text-4xl md:text-5xl">
                {hero.title}
              </h1>
              {heroBlurb && <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-white/70">{heroBlurb}</p>}
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => p.onPlay(hero.source, hero.id, hero.title, hero.cover)}
                  className="flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-[#0B0D12] transition-opacity hover:opacity-90"
                >
                  <Play className="h-4 w-4 fill-current" /> 立即播放
                </button>
                <button
                  type="button"
                  onClick={() => p.onFavorite(hero.source, hero.id, hero.title, hero.cover)}
                  className="flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-6 py-2.5 text-sm font-medium text-white backdrop-blur-md transition-colors hover:bg-white/20"
                >
                  <Plus className="h-4 w-4" /> 收藏
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      <div className="w-full px-4 pb-12 md:px-10">
        <div className="mx-auto w-full max-w-[1440px]">
          <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto pb-1">
            {CATEGORY_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setCategory(t.id)}
                className={`shrink-0 rounded-full border px-4 py-1.5 text-xs transition-colors ${
                  category === t.id
                    ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]"
                    : "border-white/[0.08] bg-[#141720] text-[#94A3B8] hover:text-white"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {p.discoverLoading ? (
            <div className="mt-6">
              <LoadingRows />
            </div>
          ) : category !== "all" ? (
            <div className="mt-6">
              <Wall
                items={category === "movies" ? (p.movies ?? []) : category === "series" ? (p.series ?? []) : (p.anime ?? [])}
                onPlay={p.onPlay}
              />
            </div>
          ) : discover.length === 0 && p.continueWatching.length === 0 && p.favorites.length === 0 ? (
            <p className="mt-6 rounded-xl border border-white/[0.08] bg-[#141720] px-4 py-10 text-center text-xs text-[#94A3B8]">
              暂无推荐，搜索你喜欢的影片吧
            </p>
          ) : (
            <>
              {p.continueWatching.length > 0 && (
                <section className="mt-8">
                  <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#F8FAFC]">
                    <History className="h-4 w-4 text-[#F59E0B]" /> 继续观看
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

              <Rail title="热门电影" icon={<Flame className="h-4 w-4" />} items={p.movies ?? []} onPlay={p.onPlay} />
              <Rail title="热播剧集" icon={<Tv className="h-4 w-4" />} items={p.series ?? []} onPlay={p.onPlay} />
              <Rail title="动漫新番" icon={<Sparkles className="h-4 w-4" />} items={p.anime ?? []} onPlay={p.onPlay} />

              <section className="mt-8">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#F8FAFC]">
                  <Heart className="h-4 w-4 text-[#F59E0B]" /> 我的收藏
                </h2>
                {p.favorites.length === 0 ? (
                  <p className="rounded-xl border border-white/[0.08] bg-[#141720] px-4 py-6 text-center text-xs text-[#94A3B8]">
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
                          className="absolute right-1.5 top-1.5 hidden rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] text-[#94A3B8] hover:text-white group-hover:block"
                        >
                          移除
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
