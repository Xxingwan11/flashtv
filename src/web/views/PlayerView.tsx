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
  const [danmakuOn, setDanmakuOn] = useState(!!p.danmuApiUrl);
  const [danmaku, setDanmaku] = useState<string[]>([]);
  const [error, setError] = useState("");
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
  const playUrl = rawUrl ? playbackUrl(rawUrl, { proxy }) : "";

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
      void loadDanmaku(p.danmuApiUrl, detail?.title ?? p.title, ep.name).then(setDanmaku);
    } else {
      setDanmaku([]);
    }
  }, [p.danmuApiUrl, danmakuOn, ep, detail?.title, p.title]);

  useEffect(() => {
    let dead = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    playerRef.current?.destroy();
    playerRef.current = null;
    if (!playUrl || !boxRef.current) return () => undefined;
    const mount = boxRef.current;
    void (async () => {
      const [{ default: Artplayer }, { default: Hls }] = await Promise.all([
        import("artplayer"),
        import("hls.js"),
      ]);
      if (dead) return;
      const player = new Artplayer({
        container: mount,
        url: playUrl,
        autoplay: true,
        pip: true,
        setting: true,
        fullscreen: true,
        theme: "#F59E0B",
        customType: {
          m3u8: (video: HTMLVideoElement, url: string) => {
            if (Hls.isSupported()) {
              const hls = new Hls({ enableWorker: true });
              hls.loadSource(url);
              hls.attachMedia(video);
            } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
              video.src = url;
            }
          },
        },
      });
      player.on("pause", () => saveRef.current());
      playerRef.current = player as unknown as { destroy: () => void };
      timer = setInterval(() => saveRef.current(), 15000);
    })();
    return () => {
      dead = true;
      if (timer) clearInterval(timer);
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [playUrl]);

  const lat = (sid: string): string => {
    const h = health[sid];
    return h ? `${Math.round(h.latencyMs)}ms` : "—";
  };

  return (
    <div className="pt-4 md:pt-6">
      <div className="mb-3 flex items-center gap-3">
        <button type="button" onClick={p.onBack} aria-label="返回" className="rounded-lg bg-panel p-2 text-mute hover:text-paper">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <h1 className="truncate text-base font-semibold md:text-lg">{detail?.title ?? p.title}</h1>
        <button
          type="button"
          onClick={p.onToggleFav}
          aria-label="收藏"
          className={`ml-auto rounded-lg p-2 ${p.isFav ? "text-accent" : "text-mute hover:text-paper"}`}
        >
          <Heart className={`h-5 w-5 ${p.isFav ? "fill-current" : ""}`} />
        </button>
      </div>

      {error && <p className="mb-3 rounded-xl border border-white/[0.08] bg-panel p-4 text-sm text-red-400">{error}</p>}

      <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-black">
        {playUrl ? (
          <div ref={boxRef} className="aspect-video w-full" />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center text-sm text-mute">
            {detail ? "暂无可播放的剧集" : "加载中…"}
          </div>
        )}
        <DanmakuOverlay lines={danmaku} enabled={danmakuOn} />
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
        danmakuAvailable={!!p.danmuApiUrl}
        danmakuOn={danmakuOn}
        danmakuCount={danmaku.length}
        onToggleDanmaku={() => setDanmakuOn((v) => !v)}
      />

      {detail?.desc && <p className="mt-4 text-[13px] leading-relaxed text-mute">{detail.desc}</p>}

      <div className="mt-4">
        <ExternalPlayerBar url={playUrl} title={ep ? `${p.title} ${ep.name}` : p.title} />
      </div>
    </div>
  );
}
