import { useCallback, useEffect, useState } from "react";
import { AuthModal } from "./components/AuthModal.js";
import { Layout, type Tab } from "./components/Layout.js";
import { OnboardingModal } from "./components/OnboardingModal.js";
import { api, setUnauthorizedHandler } from "./lib/api.js";
import type { DiscoverResult, FavoriteItem, SiteConfig, VideoItem, WatchProgress } from "./lib/types.js";
import { AdminView } from "./views/AdminView.js";
import { HomeView, type HomeCategory } from "./views/HomeView.js";
import { PlayerView } from "./views/PlayerView.js";
import { SearchView } from "./views/SearchView.js";

interface PlayTarget {
  source: string;
  videoId: string;
  title: string;
  cover: string;
  initialEpIndex?: number;
  initialPosition?: number;
}

const DEFAULT_SITE: SiteConfig = { siteName: "FlashTV", announcement: "", m3u8AdRules: [] };

const TAB_CATEGORY: Partial<Record<Tab, HomeCategory>> = {
  movies: "movies",
  series: "series",
  anime: "anime",
};

export function App() {
  const [tab, setTab] = useState<Tab>("home");
  const [role, setRole] = useState("");
  const [site, setSite] = useState<SiteConfig>(DEFAULT_SITE);
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const [progress, setProgress] = useState<WatchProgress[]>([]);
  const [query, setQuery] = useState("");
  const [play, setPlay] = useState<PlayTarget | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authHint, setAuthHint] = useState<string | undefined>(undefined);
  const [onboarding, setOnboarding] = useState(false);
  const [discover, setDiscover] = useState<DiscoverResult>({
    source: "",
    hero: null,
    movies: [],
    series: [],
    anime: [],
    items: [],
  });
  const [discoverLoading, setDiscoverLoading] = useState(true);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthHint("请先登录");
      setAuthOpen(true);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const openAuth = (hint?: string): void => {
    setAuthHint(hint);
    setAuthOpen(true);
  };

  const refreshAll = useCallback(async (): Promise<void> => {
    setDiscoverLoading(true);
    const [me, cfg, fav, prog, src, disc] = await Promise.all([
      api.me().catch(() => null),
      api.siteConfig().catch(() => null),
      api.favorites().catch(() => null),
      api.progressList().catch(() => null),
      api.sources().catch(() => null),
      api.discover().catch(() => null),
    ]);
    if (me) setRole(me.role);
    if (cfg) setSite(cfg);
    if (fav) setFavorites(fav.favorites);
    if (prog) setProgress(prog.progress);
    if (disc) {
      setDiscover({
        source: disc.source,
        hero: disc.hero ?? null,
        movies: disc.movies ?? [],
        series: disc.series ?? [],
        anime: disc.anime ?? [],
        items: disc.items,
      });
    }
    setDiscoverLoading(false);
    if (src && src.sources.length === 0 && me?.role === "admin") setOnboarding(true);
  }, []);

  useEffect(() => {
    void refreshAll();
    const t = setTimeout(() => {
      void import("artplayer").catch(() => undefined);
      void import("hls.js").catch(() => undefined);
    }, 1200);
    return () => clearTimeout(t);
  }, [refreshAll]);

  const isAdmin = role === "admin";
  const goSearch = (q: string): void => {
    setQuery(q);
    setTab("search");
  };
  const goPlay = (
    source: string,
    videoId: string,
    title: string,
    cover: string,
    initialEpIndex?: number,
    initialPosition?: number,
  ): void => {
    setPlay({ source, videoId, title, cover, initialEpIndex, initialPosition });
    setTab("player");
  };

  const addFavorite = async (source: string, videoId: string, title: string, cover: string): Promise<void> => {
    if (!role) {
      openAuth("请先登录");
      return;
    }
    const id = `${source}:${videoId}`;
    if (favorites.some((f) => f.id === id)) return;
    await api
      .addFavorite({ id, source, videoId, title, cover })
      .catch(() => undefined);
    const fav = await api.favorites().catch(() => null);
    if (fav) setFavorites(fav.favorites);
  };

  const toggleFav = async (): Promise<void> => {
    if (!play) return;
    const id = `${play.source}:${play.videoId}`;
    const exists = favorites.some((f) => f.id === id);
    if (exists) await api.removeFavorite(id).catch(() => undefined);
    else {
      await api
        .addFavorite({ id, source: play.source, videoId: play.videoId, title: play.title, cover: play.cover })
        .catch(() => undefined);
    }
    const fav = await api.favorites().catch(() => null);
    if (fav) setFavorites(fav.favorites);
  };

  const homeCategory: HomeCategory =
    tab === "movies" || tab === "series" || tab === "anime" ? (TAB_CATEGORY[tab] ?? "all") : "all";
  const showHome = tab === "home" || tab === "movies" || tab === "series" || tab === "anime";

  const items: VideoItem[] = discover.items;

  return (
    <Layout
      tab={tab}
      siteName={site.siteName}
      announcement={site.announcement}
      isAdmin={isAdmin}
      role={role}
      onTab={setTab}
      onSearch={goSearch}
      onLogin={() => openAuth()}
      onLogout={() => void api.logout().then(() => setRole(""))}
    >
      {showHome && (
        <HomeView
          key={homeCategory}
          initialCategory={homeCategory}
          continueWatching={progress}
          favorites={favorites}
          discover={items}
          movies={discover.movies}
          series={discover.series}
          anime={discover.anime}
          hero={discover.hero}
          discoverLoading={discoverLoading}
          onSearch={goSearch}
          onPlay={goPlay}
          onFavorite={(s, v, t, c) => void addFavorite(s, v, t, c)}
          onRemoveFavorite={(id) =>
            void api.removeFavorite(id).then(() => api.favorites().then((f) => setFavorites(f.favorites)).catch(() => undefined))
          }
        />
      )}
      {tab === "search" && <SearchView query={query} onQueryChange={setQuery} onPlay={goPlay} />}
      {tab === "player" && play && (
        <PlayerView
          source={play.source}
          videoId={play.videoId}
          title={play.title}
          cover={play.cover}
          initialEpIndex={play.initialEpIndex}
          initialPosition={play.initialPosition}
          danmuApiUrl={site.danmuApiUrl}
          isFav={favorites.some((f) => f.id === `${play.source}:${play.videoId}`)}
          onToggleFav={() => void toggleFav()}
          onBack={() => setTab("home")}
          onSwitch={goPlay}
        />
      )}
      {tab === "admin" && isAdmin && (
        <AdminView siteConfig={site} onSiteSaved={setSite} onOpenOnboarding={() => setOnboarding(true)} />
      )}

      <AuthModal
        open={authOpen}
        hint={authHint}
        onClose={() => setAuthOpen(false)}
        onAuthed={(r) => void refreshAll().then(() => setRole(r))}
      />
      <OnboardingModal open={onboarding && isAdmin} onClose={() => setOnboarding(false)} onDone={() => void refreshAll()} />
    </Layout>
  );
}
