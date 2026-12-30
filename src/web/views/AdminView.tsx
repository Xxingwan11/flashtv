import { Activity, Database, Flame, Gauge, Settings, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AdminSite } from "../components/AdminSite.js";
import { AdminSources } from "../components/AdminSources.js";
import { AdminUsers } from "../components/AdminUsers.js";
import { api } from "../lib/api.js";
import type { DashboardData, SiteConfig, SourceConfig, SourceHealth } from "../lib/types.js";

interface Props {
  siteConfig: SiteConfig;
  onSiteSaved: (cfg: SiteConfig) => void;
  onOpenOnboarding: () => void;
}

type TabId = "sources" | "users" | "site";

export function AdminView(p: Props) {
  const [tab, setTab] = useState<TabId>("sources");
  const [dash, setDash] = useState<DashboardData | null>(null);
  const [sources, setSources] = useState<SourceConfig[]>([]);
  const [health, setHealth] = useState<SourceHealth[]>([]);

  const refresh = useCallback(async (): Promise<void> => {
    const [d, s] = await Promise.all([
      api.dashboard().catch(() => null),
      api.sources().catch(() => null),
    ]);
    if (d) setDash(d);
    if (s) {
      setSources(s.sources);
      setHealth(s.health);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const kpis = dash
    ? [
        { icon: Activity, label: "片源在线率", value: `${Math.round(dash.sources.onlineRate * 100)}%` },
        { icon: Gauge, label: "平均延迟", value: `${Math.round(dash.sources.avgLatencyMs)}ms` },
        { icon: Database, label: "缓存命中率", value: `${Math.round(dash.cache.hitRate * 100)}%` },
        { icon: Flame, label: "今日搜索 / 播放", value: `${dash.metrics.searchCount} / ${dash.metrics.playCount}` },
      ]
    : [];

  return (
    <div className="pt-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">管理</h1>
        <button
          type="button"
          onClick={p.onOpenOnboarding}
          className="rounded-lg border border-white/[0.08] bg-panel px-3 py-1.5 text-xs text-mute hover:text-paper"
        >
          重新打开引导
        </button>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="rounded-xl border border-white/[0.08] bg-panel p-4">
              <div className="flex items-center gap-1.5 text-[11px] text-mute">
                <Icon className="h-3.5 w-3.5 text-accent" /> {k.label}
              </div>
              <div className="mt-1 text-lg font-semibold">{k.value}</div>
            </div>
          );
        })}
      </div>

      {dash && dash.metrics.topSearches.length > 0 && (
        <div className="mt-2.5 rounded-xl border border-white/[0.08] bg-panel p-4">
          <h3 className="mb-2 text-xs font-semibold text-mute">Top 热搜</h3>
          <div className="flex flex-wrap gap-1.5">
            {dash.metrics.topSearches.slice(0, 10).map((t) => (
              <span key={t.query} className="rounded-full bg-elev px-3 py-1 text-[11px] text-paper">
                {t.query} <span className="text-mute">×{t.count}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5 flex gap-1 rounded-xl border border-white/[0.08] bg-panel p-1 text-sm">
        {(
          [
            { id: "sources", label: "片源", icon: Database },
            { id: "users", label: "用户与邀请", icon: Users },
            { id: "site", label: "站点与备份", icon: Settings },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs ${
                tab === t.id ? "bg-elev text-paper" : "text-mute hover:text-paper"
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      <div className="mt-4">
        {tab === "sources" && (
          <AdminSources sources={sources} health={health} circuitDomains={dash?.circuit.domains ?? {}} onRefresh={() => void refresh()} />
        )}
        {tab === "users" && <AdminUsers />}
        {tab === "site" && <AdminSite initial={p.siteConfig} onSaved={p.onSiteSaved} />}
      </div>
    </div>
  );
}
