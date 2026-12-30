import { Gauge, MessageSquare, ShieldCheck, Zap } from "lucide-react";
import type { Episode } from "../lib/types.js";

export interface AltSource {
  source: string;
  id: string;
  cover: string;
}

interface Props {
  episodes: Episode[];
  epIndex: number;
  onEp: (i: number) => void;
  alts: AltSource[];
  latencyOf: (sid: string) => string;
  onSwitch: (a: AltSource) => void;
  proxy: boolean;
  isEmby: boolean;
  onToggleProxy: () => void;
  danmakuAvailable: boolean;
  danmakuOn: boolean;
  danmakuCount: number;
  onToggleDanmaku: () => void;
}

export function PlayerControls(p: Props) {
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={p.onToggleProxy}
          className={`flex items-center gap-1.5 rounded-full border border-white/[0.08] px-3 py-1.5 ${
            p.proxy ? "bg-panel text-paper" : "text-mute"
          }`}
        >
          {p.proxy ? <ShieldCheck className="h-3.5 w-3.5 text-accent" /> : <Zap className="h-3.5 w-3.5" />}
          {p.proxy ? "去广告代理" : p.isEmby ? "Emby 直连" : "源站直连"}
        </button>
        {p.danmakuAvailable && (
          <button
            type="button"
            onClick={p.onToggleDanmaku}
            className={`flex items-center gap-1.5 rounded-full border border-white/[0.08] px-3 py-1.5 ${
              p.danmakuOn ? "bg-panel text-paper" : "text-mute"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" /> 弹幕
            {p.danmakuOn && p.danmakuCount > 0 ? ` (${p.danmakuCount})` : ""}
          </button>
        )}
      </div>

      {p.episodes.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold text-mute">选集 · {p.episodes.length} 集</h3>
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
            {p.episodes.map((e, i) => (
              <button
                key={`${e.name}-${i}`}
                type="button"
                onClick={() => p.onEp(i)}
                className={`shrink-0 rounded-lg border px-3.5 py-2 text-xs ${
                  i === p.epIndex
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-white/[0.08] bg-panel text-mute hover:text-paper"
                }`}
              >
                {e.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {p.alts.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold text-mute">换源 · {p.alts.length} 个同名源</h3>
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
            {p.alts.map((a) => (
              <button
                key={`${a.source}:${a.id}`}
                type="button"
                onClick={() => p.onSwitch(a)}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-panel px-3.5 py-2 text-xs text-mute hover:text-paper"
              >
                <Gauge className="h-3.5 w-3.5" />
                {a.source}
                <span className="text-mute/70">{p.latencyOf(a.source)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
