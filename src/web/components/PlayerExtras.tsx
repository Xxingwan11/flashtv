import { Check, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";

export function ExternalPlayerBar({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  if (!url) return null;
  const enc = encodeURIComponent(url);
  const targets = [
    { name: "IINA", href: `iina://weblink?url=${enc}` },
    { name: "Infuse", href: `infuse://x-callback-url/play?url=${enc}` },
    { name: "nPlayer", href: `nplayer-${url}` },
    { name: "VLC", href: `vlc://${url}` },
  ];
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#141720] p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
        <ExternalLink className="h-4 w-4 text-[#F59E0B]" /> 第三方播放 · <span className="max-w-[60%] truncate">{title}</span>
      </h3>
      <div className="flex flex-wrap gap-2">
        {targets.map((t) => (
          <a
            key={t.name}
            href={t.href}
            className="rounded-xl border border-white/[0.08] bg-white/[0.06] px-4 py-2 text-xs text-white transition-colors hover:border-amber-500/50"
          >
            {t.name}
          </a>
        ))}
        <button
          type="button"
          onClick={() => void copy()}
          className="flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.06] px-4 py-2 text-xs text-white transition-colors hover:border-amber-500/50"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[#F59E0B]" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "已复制" : "复制链接"}
        </button>
      </div>
    </div>
  );
}

export function DanmakuOverlay({ lines, enabled }: { lines: string[]; enabled: boolean }) {
  if (!enabled || lines.length === 0) return null;
  const rows = lines.slice(0, 40);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {rows.map((text, i) => (
        <div
          key={i}
          className="danmaku-line absolute whitespace-nowrap text-sm text-white/90 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]"
          style={{
            top: `${(i % 10) * 9 + 2}%`,
            animationDuration: `${14 + ((i * 37) % 12)}s`,
            animationDelay: `${-((i * 53) % 14)}s`,
          }}
        >
          {text}
        </div>
      ))}
    </div>
  );
}

export interface DanmakuItem {
  text: string;
  time: number;
  color: string;
  mode: 0 | 1 | 2;
}

function normalizeDanmakuItem(d: unknown, i: number): DanmakuItem | null {
  if (typeof d === "string") {
    return d.length > 0 ? { text: d, time: (i * 6) % 600, color: "#ffffff", mode: 0 } : null;
  }
  if (typeof d !== "object" || d === null) return null;
  const o = d as Record<string, unknown>;
  const text = o["text"] ?? o["content"] ?? o["danmu"];
  if (typeof text !== "string" || text.length === 0) return null;
  const rawTime = o["time"] ?? o["start"] ?? o["position"] ?? o["p"];
  let time = typeof rawTime === "string" && rawTime.includes(",") ? Number(rawTime.split(",")[0]) : Number(rawTime);
  if (!Number.isFinite(time) || time < 0) time = (i * 6) % 600;
  const rawMode = o["mode"] ?? o["type"];
  const mode: 0 | 1 | 2 = rawMode === 1 || rawMode === "1" || rawMode === "top" ? 1 : rawMode === 2 || rawMode === "2" || rawMode === "bottom" ? 2 : 0;
  const color = typeof o["color"] === "string" && (o["color"] as string).length > 0 ? (o["color"] as string) : "#ffffff";
  return { text, time, color, mode };
}

/** Structured danmaku fetch for artplayer-plugin-danmuku; tolerates unknown provider shapes. */
export async function loadDanmakuItems(apiUrl: string, title: string, episode: string): Promise<DanmakuItem[]> {
  try {
    const u = `${apiUrl}${apiUrl.includes("?") ? "&" : "?"}title=${encodeURIComponent(title)}&episode=${encodeURIComponent(episode)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(u, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    const arr = Array.isArray(data) ? data : (data as { danmaku?: unknown; list?: unknown })?.danmaku ?? (data as { list?: unknown })?.list;
    if (!Array.isArray(arr)) return [];
    return arr
      .map((d, i) => normalizeDanmakuItem(d, i))
      .filter((d): d is DanmakuItem => d !== null)
      .slice(0, 500);
  } catch {
    return [];
  }
}

/** Best-effort danmaku fetch; tolerates unknown provider shapes. */
export async function loadDanmaku(apiUrl: string, title: string, episode: string): Promise<string[]> {
  try {
    const u = `${apiUrl}${apiUrl.includes("?") ? "&" : "?"}title=${encodeURIComponent(title)}&episode=${encodeURIComponent(episode)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(u, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    const arr = Array.isArray(data) ? data : (data as { danmaku?: unknown; list?: unknown })?.danmaku ?? (data as { list?: unknown })?.list;
    if (!Array.isArray(arr)) return [];
    return arr
      .map((d) => (typeof d === "string" ? d : (d as { text?: unknown; content?: unknown })?.text ?? (d as { content?: unknown })?.content))
      .filter((s): s is string => typeof s === "string" && s.length > 0)
      .slice(0, 100);
  } catch {
    return [];
  }
}
