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
  tsRelay: boolean;
  onToggleTsRelay: () => void;
  danmakuAvailable: boolean;
  danmakuOn: boolean;
  danmakuCount: number;
  onToggleDanmaku: () => void;
  skipIntro: number;
  skipOutro: number;
  onSkipChange: (intro: number, outro: number) => void;
}

export function PlayerControls(p: Props) {
  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="rounded-2xl border border-white/[0.08] bg-[#141720] p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={p.onToggleProxy}
            className={`flex items-center gap-1.5 rounded-full border border-white/[0.08] px-3 py-1.5 transition-colors ${
              p.proxy ? "bg-white/[0.08] text-white" : "text-[#94A3B8] hover:text-white"
            }`}
          >
            {p.proxy ? <ShieldCheck className="h-3.5 w-3.5 text-[#F59E0B]" /> : <Zap className="h-3.5 w-3.5" />}
            {p.proxy ? "去广告代理" : p.isEmby ? "Emby 直连" : "源站直连"}
          </button>
          {p.isEmby && (
            <span className="rounded-md bg-[#F59E0B] px-1.5 py-0.5 text-[10px] font-semibold text-[#0B0D12]">
              Emby 4K
            </span>
          )}
          {p.proxy && (
            <button
              type="button"
              onClick={p.onToggleTsRelay}
              aria-pressed={p.tsRelay}
              title="经服务器中继 .ts 分片（失败自动回退直连）"
              className={`flex items-center gap-1.5 rounded-full border border-white/[0.08] px-3 py-1.5 transition-colors ${
                p.tsRelay ? "bg-white/[0.08] text-white" : "text-[#94A3B8] hover:text-white"
              }`}
            >
              <Zap className={`h-3.5 w-3.5 ${p.tsRelay ? "text-[#F59E0B]" : ""}`} />
              高速中继
            </button>
          )}
          {p.danmakuAvailable && (
            <button
              type="button"
              onClick={p.onToggleDanmaku}
              aria-pressed={p.danmakuOn}
              className={`flex items-center gap-1.5 rounded-full border border-white/[0.08] px-3 py-1.5 transition-colors ${
                p.danmakuOn ? "bg-white/[0.08] text-white" : "text-[#94A3B8] hover:text-white"
              }`}
            >
              <MessageSquare className={`h-3.5 w-3.5 ${p.danmakuOn ? "text-[#F59E0B]" : ""}`} /> 弹幕
              {p.danmakuOn && p.danmakuCount > 0 ? ` (${p.danmakuCount})` : ""}
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#94A3B8]">
          <label className="flex items-center gap-1.5">
            跳过片头 (秒)
            <input
              type="number"
              min={0}
              value={p.skipIntro}
              onChange={(e) => p.onSkipChange(Number(e.target.value) || 0, p.skipOutro)}
              className="w-16 rounded-lg border border-white/[0.08] bg-[#0B0D12]/60 px-2 py-1 text-xs text-white"
            />
          </label>
          <label className="flex items-center gap-1.5">
            跳过片尾 (秒)
            <input
              type="number"
              min={0}
              value={p.skipOutro}
              onChange={(e) => p.onSkipChange(p.skipIntro, Number(e.target.value) || 0)}
              className="w-16 rounded-lg border border-white/[0.08] bg-[#0B0D12]/60 px-2 py-1 text-xs text-white"
            />
          </label>
        </div>

        {p.alts.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-semibold text-[#94A3B8]">换源 · {p.alts.length} 个同名源</h3>
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
              {p.alts.map((a) => (
                <button
                  key={`${a.source}:${a.id}`}
                  type="button"
                  onClick={() => p.onSwitch(a)}
                  className="flex shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0D12]/60 px-3.5 py-2 text-xs text-[#94A3B8] hover:text-white"
                >
                  <Gauge className="h-3.5 w-3.5" />
                  <span className="max-w-[120px] truncate">{a.source}</span>
                  {a.source === "emby" && (
                    <span className="rounded bg-[#F59E0B] px-1 py-px text-[10px] font-semibold text-[#0B0D12]">
                      Emby 4K
                    </span>
                  )}
                  <span className="text-[#94A3B8]/70">{p.latencyOf(a.source)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {p.episodes.length > 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#141720] p-4">
          <h3 className="mb-2 text-sm font-semibold text-[#94A3B8]">选集 · {p.episodes.length} 集</h3>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10">
            {p.episodes.map((e, i) => (
              <button
                key={`${e.name}-${i}`}
                type="button"
                onClick={() => p.onEp(i)}
                className={`truncate rounded-xl border px-2 py-2 text-xs transition-colors ${
                  i === p.epIndex
                    ? "border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]"
                    : "border-white/[0.08] bg-[#0B0D12]/60 text-[#94A3B8] hover:text-white"
                }`}
              >
                {e.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
