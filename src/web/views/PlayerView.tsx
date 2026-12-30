import { ArrowLeft, Heart } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DanmakuOverlay, ExternalPlayerBar, loadDanmaku, loadDanmakuItems } from "../components/PlayerExtras.js";
import { PlayerControls, type AltSource } from "../components/PlayerControls.js";
import { api, playbackUrl, streamSearch } from "../lib/api.js";
import type { DetailResult, SourceHealth, VideoItem } from "../lib/types.js";

interface Props {
  source: string;
  videoId: string;
  title: string;
  cover: string;
  initialEpIndex?: number;
  initialPosition?: number;
  danmuApiUrl?: string;
  isFav: boolean;
  onToggleFav: () => void;
  onBack: () => void;
  onSwitch: (source: string, videoId: string, title: string, cover: string, epIndex?: number, position?: number) => void;
}

type Alt = AltSource;

const VOL_KEY = "flashtv:vol";
const RATE_KEY = "flashtv:rate";
const skipKey = (source: string, videoId: string): string => `flashtv:skip:${source}:${videoId}`;

const readVolume = (): number => {
  try {
    const v = Number(localStorage.getItem(VOL_KEY));
    return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.8;
  } catch {
    return 0.8;
  }
};

const readSkip = (source: string, videoId: string): { intro: number; outro: number } => {
  try {
    const raw = localStorage.getItem(skipKey(source, videoId));
    if (!raw) return { intro: 0, outro: 0 };
    const d = JSON.parse(raw) as { intro?: unknown; outro?: unknown };
    const intro = typeof d.intro === "number" && Number.isFinite(d.intro) && d.intro >= 0 ? Math.floor(d.intro) : 0;
    const outro = typeof d.outro === "number" && Number.isFinite(d.outro) && d.outro >= 0 ? Math.floor(d.outro) : 0;
    return { intro, outro };
  } catch {
    return { intro: 0, outro: 0 };
  }
};

export function PlayerView(p: Props) {
  const [detail, setDetail] = useState<DetailResult | null>(null);
  const [epIndex, setEpIndex] = useState(0);
  const [alts, setAlts] = useState<Alt[]>([]);
  const [health, setHealth] = useState<Record<string, SourceHealth>>({});
  const [proxy, setProxy] = useState(p.source !== "emby");
  const [tsRelay, setTsRelay] = useState(p.source !== "emby");
  const [danmakuOn, setDanmaku] = useState(!!p.danmuApiUrl);
  const [danmaku, setDanmakuLines] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [directFallback, setDirectFallback] = useState(false);
  const [pluginDanmaku, setPluginDanmaku] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [skip, setSkip] = useState(() => readSkip(p.source, p.videoId));
  const boxRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<{ destroy: () => void } | null>(null);
  const saveRef = useRef<() => void>(() => undefined);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 4000);
  }, []);
  const showNoticeRef = useRef(showNotice);
  showNoticeRef.current = showNotice;

  useEffect(() => {
    let dead = false;
    setDetail(null);
    setError("");
    api
      .detail(p.source, p.videoId)
      .then((d) => {
        if (dead) return;
        setDetail(d);
        const pending = altResumeRef.current;
        altResumeRef.current = null;
        const wantEp = p.initialEpIndex ?? pending?.epIndex;
        if (typeof wantEp === "number" && Number.isFinite(wantEp) && d.episodes.length > 0) {
          setEpIndex(Math.min(Math.max(0, Math.floor(wantEp)), d.episodes.length - 1));
        } else {
          setEpIndex(0);
        }
      })
      .catch(() => {
        if (!dead) setError("详情加载失败");
      });
    return () => {
      dead = true;
    };
  }, [p.source, p.videoId, p.initialEpIndex]);

  // Skip intro/outro settings per video.
  useEffect(() => {
    setSkip(readSkip(p.source, p.videoId));
  }, [p.source, p.videoId]);

  const onSkipChange = useCallback(
    (intro: number, outro: number) => {
      const next = {
        intro: Math.max(0, Math.floor(intro)),
        outro: Math.max(0, Math.floor(outro)),
      };
      setSkip(next);
      try {
        localStorage.setItem(skipKey(p.source, p.videoId), JSON.stringify(next));
      } catch {
        /* ignore storage errors */
      }
    },
    [p.source, p.videoId],
  );

  useEffect(() => {
    const ctrl = streamSearch(p.title, {
      onEvent: (ev) => {
        if (ev.items.length === 0) return;
        setAlts((prev) => {
          const next = [...prev];
          for (const it of ev.items as VideoItem[]) {
            if (it.source === p.source && it.id === p.videoId) continue;
            if (!next.some((a) => a.source === it.source && a.id === it.id)) {
              next.push({ source: it.source, id: it.id, cover: it.cover });
            }
          }
          return next.slice(0, 12);
        });
      },
      onDone: () => undefined,
      onError: () => undefined,
    });
    api
      .sources()
      .then((r) => {
        const m: Record<string, SourceHealth> = {};
        for (const h of r.health) m[h.sourceId] = h;
        setHealth(m);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [p.title, p.source, p.videoId]);

  const episodes = detail?.episodes ?? [];
  const ep = episodes[epIndex];
  const rawUrl = ep?.url ?? "";
  const usingProxy = proxy && !directFallback;
  const basePlayUrl = rawUrl ? (usingProxy ? (ep?.proxyUrl || playbackUrl(rawUrl, { proxy: true })) : rawUrl) : "";
  const playUrl =
    usingProxy && tsRelay && basePlayUrl.startsWith("/api/m3u8?") && !basePlayUrl.includes("ts=1")
      ? `${basePlayUrl}&ts=1`
      : basePlayUrl;

  useEffect(() => {
    setDirectFallback(false);
    setError("");
  }, [rawUrl, proxy, tsRelay, epIndex]);

  const save = useCallback(() => {
    const v = boxRef.current?.querySelector("video");
    if (!rawUrl) return;
    void api
      .saveProgress({
        key: `${p.source}:${p.videoId}:${epIndex}`,
        source: p.source,
        videoId: p.videoId,
        episodeIndex: epIndex,
        position: Math.floor(v?.currentTime ?? 0),
        duration: Math.floor(v?.duration ?? 0),
        updatedAt: new Date().toISOString(),
      })
      .catch(() => undefined);
  }, [rawUrl, p.source, p.videoId, epIndex]);
  saveRef.current = save;

  useEffect(() => {
    if (p.danmuApiUrl && danmakuOn && ep) {
      void loadDanmaku(p.danmuApiUrl, detail?.title ?? p.title, ep.name).then(setDanmakuLines);
    } else {
      setDanmakuLines([]);
    }
  }, [p.danmuApiUrl, danmakuOn, ep, detail?.title, p.title]);

  const danmakuOnRef = useRef(danmakuOn);
  danmakuOnRef.current = danmakuOn;
  const usingProxyRef = useRef(usingProxy);
  usingProxyRef.current = usingProxy;
  const tsRelayRef = useRef(tsRelay);
  tsRelayRef.current = tsRelay;
  const directFallbackRef = useRef(directFallback);
  directFallbackRef.current = directFallback;
  const epIndexRef = useRef(epIndex);
  epIndexRef.current = epIndex;
  const epCountRef = useRef(episodes.length);
  epCountRef.current = episodes.length;
  const altsRef = useRef(alts);
  altsRef.current = alts;
  const healthRef = useRef(health);
  healthRef.current = health;
  const skipRef = useRef(skip);
  skipRef.current = skip;
  const pRef = useRef(p);
  pRef.current = p;
  const lastTimeRef = useRef(0);
  const triedAltsRef = useRef<Set<string>>(new Set());
  const altResumeRef = useRef<{ epIndex: number; time: number } | null>(null);

  const resumeRef = useRef<{ position: number } | null>(null);
  const didResumeRef = useRef(false);

  // Refresh resume (刷新续播): load saved position for this episode.
  useEffect(() => {
    didResumeRef.current = false;
    resumeRef.current =
      typeof p.initialPosition === "number" && Number.isFinite(p.initialPosition) && p.initialPosition > 1
        ? { position: p.initialPosition }
        : null;
    lastTimeRef.current = 0;
    if (!rawUrl) return;
    const key = `${p.source}:${p.videoId}:${epIndex}`;
    let dead = false;
    fetch(`/api/progress?key=${encodeURIComponent(key)}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: unknown) => {
        if (dead || resumeRef.current) return;
        const pos = (d as { progress?: { position?: unknown } } | null)?.progress?.position;
        if (typeof pos === "number" && Number.isFinite(pos)) resumeRef.current = { position: pos };
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [p.source, p.videoId, epIndex, rawUrl, p.initialPosition]);

  // Persist progress on page unload.
  useEffect(() => {
    const h = (): void => saveRef.current();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  // Keyboard shortcuts (ignored inside form fields).
  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const mount = boxRef.current;
      const video = mount?.querySelector("video");
      if (!video) return;
      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        if (video.paused) void video.play().catch(() => undefined);
        else video.pause();
      } else if (e.key === "ArrowLeft") {
        video.currentTime = Math.max(0, video.currentTime - 10);
      } else if (e.key === "ArrowRight") {
        video.currentTime = Math.min(video.duration || video.currentTime + 10, video.currentTime + 10);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        video.volume = Math.min(1, video.volume + 0.1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        video.volume = Math.max(0, video.volume - 0.1);
      } else if (e.key === "f" || e.key === "F") {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        else void mount?.requestFullscreen().catch(() => undefined);
      } else if (e.key === "n" || e.key === "N") {
        if (epIndexRef.current + 1 < epCountRef.current) setEpIndex(epIndexRef.current + 1);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  useEffect(() => {
    let dead = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let hlsRef: { destroy: () => void } | null = null;
    playerRef.current?.destroy();
    playerRef.current = null;
    setPluginDanmaku(false);
    if (!playUrl || !boxRef.current) return () => undefined;
    const mount = boxRef.current;
    const captureTime = (): number => {
      const v = mount.querySelector("video");
      const t = v && Number.isFinite(v.currentTime) ? v.currentTime : lastTimeRef.current;
      return Number.isFinite(t) ? t : 0;
    };
    const seedResume = (t: number): void => {
      if (Number.isFinite(t) && t > 1) resumeRef.current = { position: t };
      didResumeRef.current = false;
    };
    const latencyNum = (sid: string): number => {
      const h = healthRef.current[sid];
      return h && Number.isFinite(h.latencyMs) ? h.latencyMs : Number.MAX_SAFE_INTEGER;
    };
    const advanceStage = (): void => {
      const t = captureTime();
      const props = pRef.current;
      if (usingProxyRef.current && tsRelayRef.current) {
        // Stage 1 (tsRelay) -> Stage 2 (proxy without ts=1).
        seedResume(t);
        setTsRelay(false);
        showNoticeRef.current("已自动切换代理播放");
      } else if (usingProxyRef.current && !directFallbackRef.current) {
        // Stage 2 (proxy) -> Stage 3 (direct rawUrl).
        directFallbackRef.current = true;
        seedResume(t);
        setDirectFallback(true);
        showNoticeRef.current("已自动切换直连播放");
      } else {
        // Stage 3 (direct) -> Stage 4: fastest untried alt source.
        triedAltsRef.current.add(`${props.source}:${props.videoId}`);
        const sorted = [...altsRef.current]
          .filter((a) => !triedAltsRef.current.has(`${a.source}:${a.id}`))
          .sort((a, b) => latencyNum(a.source) - latencyNum(b.source));
        const pick = sorted[0];
        if (!pick) {
          setError("播放失败：代理与直连均无法播放，请尝试切换其他源，或使用 IINA / Infuse / VLC 打开播放");
          return;
        }
        triedAltsRef.current.add(`${pick.source}:${pick.id}`);
        altResumeRef.current = { epIndex: epIndexRef.current, time: t };
        showNoticeRef.current("当前线路异常，已自动切换备用源");
        props.onSwitch(pick.source, pick.id, props.title, pick.cover, epIndexRef.current, Math.floor(t));
      }
    };
    const failDirect = (): void => {
      setError("播放失败：代理与直连均无法播放，请尝试切换其他源，或使用 IINA / Infuse / VLC 打开播放");
    };
    void (async () => {
      const [{ default: Artplayer }, { default: Hls }] = await Promise.all([
        import("artplayer"),
        import("hls.js"),
      ]);
      if (dead) return;
      // Real in-player danmaku: lazy-load the plugin only when needed so the
      // initial bundle stays small; falls back to the overlay when unavailable.
      type ArtPlugins = NonNullable<ConstructorParameters<typeof Artplayer>[0]["plugins"]>;
      let extraPlugins: ArtPlugins = [];
      if (pRef.current.danmuApiUrl && danmakuOnRef.current) {
        try {
          const [{ default: artplayerPluginDanmuku }] = await Promise.all([
            import("artplayer-plugin-danmuku"),
          ]);
          if (dead) return;
          const items = await loadDanmakuItems(pRef.current.danmuApiUrl ?? "", detail?.title ?? pRef.current.title, ep?.name ?? "");
          if (dead) return;
          if (items.length > 0) {
            extraPlugins = [artplayerPluginDanmuku({ danmuku: items, speed: 6, opacity: 0.85, fontSize: 22 })];
          }
        } catch {
          extraPlugins = [];
        }
      }
      const isHls = /\.m3u8(\?|$)/i.test(rawUrl) || playUrl.startsWith("/api/m3u8");
      const readRate = (): number => {
        try {
          const v = Number(localStorage.getItem(RATE_KEY));
          return Number.isFinite(v) && v > 0 && v <= 4 ? v : 1;
        } catch {
          return 1;
        }
      };
      const player = new Artplayer({
        container: mount,
        url: playUrl,
        type: isHls ? "m3u8" : "",
        poster: p.cover || undefined,
        lang: "zh-cn",
        volume: readVolume(),
        autoplay: true,
        playbackRate: true,
        fullscreen: true,
        fullscreenWeb: true,
        pip: true,
        airplay: true,
        playsInline: true,
        fastForward: true,
        autoOrientation: true,
        lock: true,
        mutex: true,
        setting: true,
        theme: "#F59E0B",
        plugins: extraPlugins,
        moreVideoAttr: { crossOrigin: "anonymous" },
        customType: {
          m3u8: (video: HTMLVideoElement, url: string) => {
            if (Hls.isSupported()) {
              const hls = new Hls({
                debug: false,
                enableWorker: true,
                maxBufferLength: 45,
                backBufferLength: 30,
                maxBufferSize: 60 * 1000 * 1000,
                startFragPrefetch: true,
                fragLoadingMaxRetry: 4,
                xhrSetup: (xhr: XMLHttpRequest, reqUrl: string) => {
                  xhr.withCredentials =
                    reqUrl.startsWith("/") || reqUrl.startsWith(window.location.origin);
                },
              });
              let mediaRecoveryCount = 0;
              hlsRef = hls as unknown as { destroy: () => void };
              hls.on(Hls.Events.ERROR, (_ev: unknown, data: { fatal?: boolean; type?: unknown }) => {
                if (!data?.fatal) return;
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryCount < 2) {
                  mediaRecoveryCount += 1;
                  try {
                    hls.recoverMediaError();
                  } catch {
                    /* fall through to failover */
                    advanceStage();
                  }
                  return;
                }
                advanceStage();
              });
              hls.loadSource(url);
              hls.attachMedia(video);
            } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
              video.src = url;
            }
          },
        },
      });
      const video = mount.querySelector("video");
      try {
        if (video) video.playbackRate = readRate();
      } catch {
        /* ignore rate restore errors */
      }
      const seekTo = (t: number): void => {
        try {
          if (video) video.currentTime = t;
        } catch {
          /* ignore seek errors */
        }
      };
      const tryResume = (): void => {
        if (didResumeRef.current || !video) return;
        const dur = video.duration;
        if (!Number.isFinite(dur) || dur <= 0) return;
        didResumeRef.current = true;
        const alt = altResumeRef.current;
        if (alt) altResumeRef.current = null;
        const saved = alt ? { position: alt.time } : resumeRef.current;
        const sk = skipRef.current;
        if (saved && Number.isFinite(saved.position) && saved.position > 5 && saved.position < dur - 5) {
          // Saved resume beyond the intro wins; otherwise fall through to the intro.
          if (saved.position > sk.intro) {
            seekTo(saved.position);
            return;
          }
        }
        if (sk.intro > 0 && sk.intro < dur - 5) seekTo(sk.intro);
      };
      const onRate = (): void => {
        try {
          if (video) localStorage.setItem(RATE_KEY, String(video.playbackRate));
        } catch {
          /* ignore storage errors */
        }
      };
      const onVolume = (): void => {
        try {
          if (video) localStorage.setItem(VOL_KEY, String(video.volume));
        } catch {
          /* ignore storage errors */
        }
      };
      const onTime = (): void => {
        if (!video) return;
        lastTimeRef.current = video.currentTime;
        const sk = skipRef.current;
        const dur = video.duration;
        if (
          sk.outro > 0 &&
          Number.isFinite(dur) &&
          dur > sk.outro + 30 &&
          video.currentTime >= dur - sk.outro &&
          epIndexRef.current + 1 < epCountRef.current
        ) {
          setEpIndex(epIndexRef.current + 1);
        }
      };
      const onSeeked = (): void => saveRef.current();
      const onEnded = (): void => {
        if (epIndexRef.current + 1 < epCountRef.current) setEpIndex(epIndexRef.current + 1);
      };
      video?.addEventListener("loadedmetadata", tryResume);
      video?.addEventListener("canplay", tryResume);
      video?.addEventListener("timeupdate", onTime);
      video?.addEventListener("ratechange", onRate);
      video?.addEventListener("volumechange", onVolume);
      video?.addEventListener("seeked", onSeeked);
      video?.addEventListener("ended", onEnded);
      player.on("pause", () => saveRef.current());
      player.on("seek", () => saveRef.current());
      player.on("error", () => {
        advanceStage();
      });
      playerRef.current = player as unknown as { destroy: () => void };
      if (!dead && extraPlugins.length > 0) setPluginDanmaku(true);
      timer = setInterval(() => saveRef.current(), 10000);
    })();
    return () => {
      dead = true;
      if (timer) clearInterval(timer);
      try {
        hlsRef?.destroy();
      } catch {
        /* ignore hls teardown errors */
      }
      playerRef.current?.destroy();
      playerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playUrl]);

  // Toggle the in-player danmaku layer without rebuilding the player.
  useEffect(() => {
    const plugin = (
      playerRef.current as unknown as {
        plugins?: { artplayerPluginDanmuku?: { show?: () => void; hide?: () => void } };
      } | null
    )?.plugins?.artplayerPluginDanmuku;
    if (!plugin) return;
    try {
      if (danmakuOn) plugin.show?.();
      else plugin.hide?.();
    } catch {
      /* ignore plugin toggle errors */
    }
  }, [danmakuOn, pluginDanmaku]);

  const lat = (sid: string): string => {
    const h = health[sid];
    return h ? `${Math.round(h.latencyMs)}ms` : "—";
  };

  return (
    <div className="w-full px-4 pt-4 md:px-10 md:pt-6">
      <div className="mx-auto w-full max-w-[1440px]">
        <div className="mb-3 flex items-center gap-3">
          <button
            type="button"
            onClick={p.onBack}
            aria-label="返回"
            className="rounded-xl border border-white/[0.08] bg-[#141720] p-2 text-[#94A3B8] hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="truncate text-base font-semibold md:text-lg">{detail?.title ?? p.title}</h1>
          <button
            type="button"
            onClick={p.onToggleFav}
            aria-label="收藏"
            className={`ml-auto rounded-xl border border-white/[0.08] bg-[#141720] p-2 ${
              p.isFav ? "text-[#F59E0B]" : "text-[#94A3B8] hover:text-white"
            }`}
          >
            <Heart className={`h-5 w-5 ${p.isFav ? "fill-current" : ""}`} />
          </button>
        </div>

        {error && (
          <p className="mb-3 rounded-2xl border border-white/[0.08] bg-[#141720] p-4 text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="mx-auto w-full max-w-[1440px] overflow-hidden rounded-2xl border border-white/[0.06] bg-black shadow-2xl">
          <div className="relative">
            {playUrl ? (
              <div ref={boxRef} className="aspect-video w-full" />
            ) : (
              <div className="flex aspect-video w-full items-center justify-center text-sm text-[#94A3B8]">
                {detail ? "暂无可播放的剧集" : "加载中…"}
              </div>
            )}
            <DanmakuOverlay lines={danmaku} enabled={danmakuOn && !pluginDanmaku} />
            {notice && playUrl && (
              <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-white/10 bg-black/70 px-3 py-1 text-xs text-white">
                {notice}
              </div>
            )}
          </div>
        </div>

        <PlayerControls
          episodes={episodes}
          epIndex={epIndex}
          onEp={setEpIndex}
          alts={alts}
          latencyOf={lat}
          onSwitch={(a) => {
            const v = boxRef.current?.querySelector("video");
            p.onSwitch(a.source, a.id, p.title, a.cover, epIndexRef.current, Math.floor(v?.currentTime ?? 0));
          }}
          proxy={proxy}
          isEmby={p.source === "emby"}
          onToggleProxy={() => setProxy((v) => !v)}
          tsRelay={tsRelay}
          onToggleTsRelay={() => setTsRelay((v) => !v)}
          danmakuAvailable={!!p.danmuApiUrl}
          danmakuOn={danmakuOn}
          danmakuCount={danmaku.length}
          onToggleDanmaku={() => setDanmaku((v) => !v)}
          skipIntro={skip.intro}
          skipOutro={skip.outro}
          onSkipChange={onSkipChange}
        />

        {detail?.desc && <p className="mt-4 text-[13px] leading-relaxed text-[#94A3B8]">{detail.desc}</p>}

        <div className="mt-4 pb-2">
          <ExternalPlayerBar url={rawUrl || playUrl} title={ep ? `${p.title} ${ep.name}` : p.title} />
        </div>
      </div>
    </div>
  );
}
