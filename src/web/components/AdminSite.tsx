import { Download, Upload } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../lib/api.js";
import type { BackupPayload, SiteConfig } from "../lib/types.js";

interface Props {
  initial: SiteConfig;
  onSaved: (cfg: SiteConfig) => void;
}

export function AdminSite(p: Props) {
  const [cfg, setCfg] = useState<SiteConfig>(p.initial);
  const [adRules, setAdRules] = useState((p.initial.m3u8AdRules ?? []).join("\n"));
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (k: keyof SiteConfig, v: string): void => setCfg((c) => ({ ...c, [k]: v }));
  const input =
    "w-full rounded-lg border border-white/[0.08] bg-elev px-3 py-2 text-sm text-paper placeholder:text-mute/60 focus:outline-none focus:border-accent/60";

  const save = async (): Promise<void> => {
    setBusy(true);
    setMsg("");
    try {
      const rules = adRules.split("\n").map((s) => s.trim()).filter(Boolean);
      await api.updateSiteConfig({ ...cfg, m3u8AdRules: rules });
      setMsg("已保存");
      p.onSaved({ ...cfg, m3u8AdRules: rules });
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const exportBackup = async (): Promise<void> => {
    const data = await api.backupExport().catch(() => null);
    if (!data) {
      setMsg("导出失败");
      return;
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `flashtv-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importBackup = async (file: File): Promise<void> => {
    setMsg("");
    try {
      const data = JSON.parse(await file.text()) as BackupPayload;
      const r = (await api.backupImport(data)) as { sources: number; favorites: number; progress: number };
      setMsg(`恢复完成：片源 ${r.sources} · 收藏 ${r.favorites} · 进度 ${r.progress}`);
    } catch {
      setMsg("备份文件无效");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-white/[0.08] bg-panel p-4">
        <h3 className="mb-3 text-sm font-semibold">站点设置</h3>
        <div className="flex flex-col gap-2.5">
          <input value={cfg.siteName} onChange={(e) => set("siteName", e.target.value)} placeholder="站点名称" className={input} />
          <input value={cfg.announcement} onChange={(e) => set("announcement", e.target.value)} placeholder="公告（选填，首页顶部展示）" className={input} />
          <input value={cfg.danmuApiUrl ?? ""} onChange={(e) => set("danmuApiUrl", e.target.value)} placeholder="弹幕 API 地址（选填）" className={input} />
          <input value={cfg.openlistUrl ?? ""} onChange={(e) => set("openlistUrl", e.target.value)} placeholder="OpenList 地址（选填）" className={input} />
          <textarea
            value={adRules}
            onChange={(e) => setAdRules(e.target.value)}
            placeholder="m3u8 去广告规则，每行一条"
            rows={3}
            className={`${input} font-mono text-xs`}
          />
          {msg && <p className="text-xs text-mute">{msg}</p>}
          <button
            type="button"
            disabled={busy || !cfg.siteName.trim()}
            onClick={() => void save()}
            className="w-fit rounded-lg bg-accent px-5 py-2 text-xs font-semibold text-ink hover:bg-accent-h disabled:opacity-40"
          >
            {busy ? "保存中…" : "保存设置"}
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-white/[0.08] bg-panel p-4">
        <h3 className="mb-3 text-sm font-semibold">备份与恢复</h3>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void exportBackup()}
            className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-elev px-4 py-2 text-xs text-paper hover:border-accent/50"
          >
            <Download className="h-3.5 w-3.5" /> 导出备份
          </button>
          <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.08] bg-elev px-4 py-2 text-xs text-paper hover:border-accent/50">
            <Upload className="h-3.5 w-3.5" /> 导入备份
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importBackup(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
