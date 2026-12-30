import { ArrowLeft, Heart } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DanmakuOverlay, ExternalPlayerBar, loadDanmaku } from "../components/PlayerExtras.js";
import { PlayerControls, type AltSource } from "../components/PlayerControls.js";
import { api, playbackUrl, streamSearch } from "../lib/api.js";
import type { DetailResult, SourceHealth, VideoItem } from "../lib/types.js";

interface Props {
  source: string;
  videoId: string;
  title: string;
  cover: string;
  danmuApiUrl?: string;
  isFav: boolean;
  onToggleFav: () => void;
  onBack: () => void;
  onSwitch: (source: string, videoId: string, title: string, cover: string) => void;
}

type Alt = AltSource;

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
  const [fallbackNotice, setFallbackNotice] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<{ destroy: () => void } | null>(null);
  const saveRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let dead = false;
    setDetail(null);
    setError("");
    api
      .detail(p.source, p.videoId)
      .then((d) => {
        if (!dead) {
          setDetail(d);
          setEpIndex(0);
        }
      })
      .catch(() => {
        if (!dead) setError("详情加载失败");
      });
    return () => {
      dead = true;
    };
  }, [p.source, p.videoId]);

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
    setFallbackNotice(false);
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

  const usingProxyRef = useRef(usingProxy);
  usingProxyRef.current = usingProxy;
  const directFallbackRef = useRef(directFallback);
  directFallbackRef.current = directFallback;
  const epIndexRef = useRef(epIndex);
  epIndexRef.current = epIndex;
  const epCountRef = useRef(episodes.length);
  epCountRef.current = episodes.length;

  const RATE_KEY = "flashtv:rate";
  const resumeRef = useRef<{ position: number } | null>(null);
  const didResumeRef = useRef(false);

  // Refresh resume (刷新续播): load saved position for this episode.
  useEffect(() => {
    didResumeRef.current = false;
    resumeRef.current = null;
    if (!rawUrl) return;
    const key = `${p.source}:${p.videoId}:${epIndex}`;
    let dead = false;
    fetch(`/api/progress?key=${encodeURIComponent(key)}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: unknown) => {
        if (dead) return;
        const pos = (d as { progress?: { position?: unknown } } | null)?.progress?.position;
        if (typeof pos === "number" && Number.isFinite(pos)) resumeRef.current = { position: pos };
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [p.source, p.videoId, epIndex, rawUrl]);

  // Persist progress on page unload.
  useEffect(() => {
    const h = (): void => saveRef.current();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  useEffect(() => {
    let dead = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let hlsRef: { destroy: () => void } | null = null;
    playerRef.current?.destroy();
    playerRef.current = null;
    if (!playUrl || !boxRef.current) return () => undefined;
    const mount = boxRef.current;
    const fallBackOnce = (): void => {
      if (directFallbackRef.current) return;
      directFallbackRef.current = true;
      setDirectFallback(true);
      setFallbackNotice(true);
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
        autoplay: true,
        pip: true,
        setting: true,
        fullscreen: true,
        theme: "#F59E0B",
        customType: {
          m3u8: (video: HTMLVideoElement, url: string) => {
            if (Hls.isSupported()) {
              const hls = new Hls({
                enableWorker: true,
                maxBufferLength: 60,
                maxMaxBufferLength: 120,
                startFragPrefetch: true,
                fragLoadingMaxRetry: 4,
                xhrSetup: (xhr, reqUrl) => {
                  xhr.withCredentials = reqUrl.startsWith("/") || reqUrl.startsWith(window.location.origin);
                },
              });
              hlsRef = hls as unknown as { destroy: () => void };
              hls.on(Hls.Events.ERROR, (_ev: unknown, data: { fatal?: boolean; type?: string }) => {
                if (!data?.fatal) return;
                if (usingProxyRef.current) fallBackOnce();
                else failDirect();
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
      const tryResume = (): void => {
        if (didResumeRef.current || !video) return;
        const saved = resumeRef.current;
        const dur = video.duration;
        if (!saved || !Number.isFinite(dur) || dur <= 0) return;
        didResumeRef.current = true;
        if (saved.position > 5 && saved.position < dur - 5) {
          try {
            video.currentTime = saved.position;
          } catch {
            /* ignore seek errors */
          }
        }
      };
      const onRate = (): void => {
        try {
          if (video) localStorage.setItem(RATE_KEY, String(video.playbackRate));
        } catch {
          /* ignore storage errors */
        }
      };
      const onSeeked = (): void => saveRef.current();
      const onEnded = (): void => {
        if (epIndexRef.current + 1 < epCountRef.current) setEpIndex(epIndexRef.current + 1);
      };
      video?.addEventListener("loadedmetadata", tryResume);
      video?.addEventListener("canplay", tryResume);
      video?.addEventListener("ratechange", onRate);
      video?.addEventListener("seeked", onSeeked);
      video?.addEventListener("ended", onEnded);
      player.on("pause", () => saveRef.current());
      player.on("seek", () => saveRef.current());
      player.on("error", () => {
        if (usingProxyRef.current) fallBackOnce();
        else failDirect();
      });
      playerRef.current = player as unknown as { destroy: () => void };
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
  }, [playUrl]);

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
            <DanmakuOverlay lines={danmaku} enabled={danmakuOn} />
            {fallbackNotice && playUrl && (
              <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-white/10 bg-black/70 px-3 py-1 text-xs text-white">
                已自动切换直连播放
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
          onSwitch={(a) => p.onSwitch(a.source, a.id, p.title, a.cover)}
          proxy={proxy}
          isEmby={p.source === "emby"}
          onToggleProxy={() => setProxy((v) => !v)}
          tsRelay={tsRelay}
          onToggleTsRelay={() => setTsRelay((v) => !v)}
          danmakuAvailable={!!p.danmuApiUrl}
          danmakuOn={danmakuOn}
          danmakuCount={danmaku.length}
          onToggleDanmaku={() => setDanmaku((v) => !v)}
        />

        {detail?.desc && <p className="mt-4 text-[13px] leading-relaxed text-[#94A3B8]">{detail.desc}</p>}

        <div className="mt-4 pb-2">
          <ExternalPlayerBar url={rawUrl || playUrl} title={ep ? `${p.title} ${ep.name}` : p.title} />
        </div>
      </div>
    </div>
  );
}
