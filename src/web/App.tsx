import { LogIn, LogOut } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AuthModal } from "./components/AuthModal.js";
import { Layout, type Tab } from "./components/Layout.js";
import { OnboardingModal } from "./components/OnboardingModal.js";
import { api, setUnauthorizedHandler } from "./lib/api.js";
import type { FavoriteItem, SiteConfig, VideoItem, WatchProgress } from "./lib/types.js";
import { AdminView } from "./views/AdminView.js";
import { HomeView } from "./views/HomeView.js";
import { PlayerView } from "./views/PlayerView.js";
import { SearchView } from "./views/SearchView.js";

interface PlayTarget {
  source: string;
  videoId: string;
  title: string;
  cover: string;
}

const DEFAULT_SITE: SiteConfig = { siteName: "FlashTV", announcement: "", m3u8AdRules: [] };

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
  const [discover, setDiscover] = useState<VideoItem[]>([]);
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
    if (disc) setDiscover(disc.items);
    setDiscoverLoading(false);
    if (src && src.sources.length === 0 && me?.role === "admin") setOnboarding(true);
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const isAdmin = role === "admin";
  const goSearch = (q: string): void => {
    setQuery(q);
    setTab("search");
  };
  const goPlay = (source: string, videoId: string, title: string, cover: string): void => {
    setPlay({ source, videoId, title, cover });
    setTab("player");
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

  return (
    <Layout
      tab={tab}
      siteName={site.siteName}
      announcement={site.announcement}
      isAdmin={isAdmin}
      onTab={setTab}
      onSearchFocus={() => goSearch(query)}
    >
      <div className="flex justify-end pt-4">
        {role ? (
          <button
            type="button"
            onClick={() => void api.logout().then(() => setRole(""))}
            className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-panel px-3 py-1.5 text-xs text-mute hover:text-paper"
          >
            <LogOut className="h-3.5 w-3.5" /> {role} · 退出
          </button>
        ) : (
          <button
            type="button"
            onClick={() => openAuth()}
            className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-panel px-3 py-1.5 text-xs text-mute hover:text-paper"
          >
            <LogIn className="h-3.5 w-3.5" /> 登录
          </button>
        )}
      </div>

      {tab === "home" && (
        <HomeView
          continueWatching={progress}
          favorites={favorites}
          discover={discover}
          discoverLoading={discoverLoading}
          onSearch={goSearch}
          onPlay={goPlay}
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
