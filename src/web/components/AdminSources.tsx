import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../lib/api.js";
import type { SourceConfig, SourceHealth } from "../lib/types.js";

interface Props {
  sources: SourceConfig[];
  health: SourceHealth[];
  circuitDomains: Record<string, string>;
  onRefresh: () => void;
}

export function AdminSources(p: Props) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const lat = (id: string): string => {
    const h = p.health.find((x) => x.sourceId === id);
    return h ? `${Math.round(h.latencyMs)}ms` : "—";
  };
  const circuit = (s: SourceConfig): string => {
    try {
      return p.circuitDomains[new URL(s.api).hostname] ?? "—";
    } catch {
      return "—";
    }
  };

  const sync = async (): Promise<void> => {
    if (!url.trim()) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await api.syncSources(url.trim());
      setMsg(`导入成功：${r.added} 个片源`);
      setUrl("");
      p.onRefresh();
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "导入失败");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string): Promise<void> => {
    await api.deleteSource(id).catch(() => undefined);
    p.onRefresh();
  };
  const toggle = async (s: SourceConfig): Promise<void> => {
    await api.addSource({ ...s, enabled: !s.enabled }).catch(() => undefined);
    p.onRefresh();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-white/[0.08] bg-panel p-4">
        <h3 className="mb-3 text-sm font-semibold">订阅导入 · MoonTV / TVBox / LibreTV</h3>
        <div className="flex gap-2">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…/config.json"
            className="flex-1 rounded-lg border border-white/[0.08] bg-elev px-3 py-2 text-sm placeholder:text-mute/60 focus:outline-none focus:border-accent/60"
          />
          <button
            type="button"
            disabled={busy || !url.trim()}
            onClick={() => void sync()}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-ink hover:bg-accent-h disabled:opacity-40"
          >
            <RefreshCw className="h-3.5 w-3.5" /> 同步
          </button>
        </div>
        {msg && <p className="mt-2 text-xs text-mute">{msg}</p>}
      </div>

      <div className="flex items-center gap-2 text-sm font-semibold text-mute">
        <Plus className="h-4 w-4" /> 片源 · {p.sources.length}
      </div>
      {p.sources.map((s) => (
        <div key={s.id} className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-panel px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm text-paper">{s.name}</div>
            <div className="truncate text-[11px] text-mute">{s.api}</div>
          </div>
          <span className="rounded-md bg-elev px-2 py-0.5 text-[10px] text-mute">{s.visibility}</span>
          <span
            className={`rounded-md px-2 py-0.5 text-[10px] ${
              circuit(s) === "OPEN" ? "bg-red-500/15 text-red-400" : "bg-emerald-500/15 text-emerald-400"
            }`}
          >
            {circuit(s)}
          </span>
          <span className="text-[11px] text-mute">{lat(s.id)}</span>
          <button
            type="button"
            onClick={() => void toggle(s)}
            className="rounded-md border border-white/[0.08] bg-elev px-2 py-1 text-[11px] text-mute hover:text-paper"
          >
            {s.enabled ? "禁用" : "启用"}
          </button>
          <button
            type="button"
            onClick={() => void remove(s.id)}
            aria-label={`删除 ${s.name}`}
            className="text-mute hover:text-red-400"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
