import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../lib/api.js";

interface Props {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}

const PRESET = "https://raw.githubusercontent.com/hafrey1/LunaTV-config/main/jingjian.json";

export function OnboardingModal(p: Props) {
  const [step, setStep] = useState(0);
  const [subUrl, setSubUrl] = useState("");
  const [siteName, setSiteName] = useState("");
  const [danmu, setDanmu] = useState("");
  const [openlist, setOpenlist] = useState("");
  const [imported, setImported] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!p.open) return null;

  const doSync = async (): Promise<void> => {
    if (!subUrl.trim()) {
      setError("请先粘贴订阅链接，或使用一键预设");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const r = await api.syncSources(subUrl.trim());
      setImported(r.added);
      setStep(1);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "导入失败");
    } finally {
      setBusy(false);
    }
  };

  const saveSite = async (): Promise<void> => {
    setBusy(true);
    setError("");
    try {
      const cur = await api.siteConfig().catch(() => null);
      await api.updateSiteConfig({
        siteName: siteName.trim() || cur?.siteName || "FlashTV",
        announcement: cur?.announcement ?? "",
        danmuApiUrl: danmu.trim() || undefined,
        openlistUrl: openlist.trim() || undefined,
      });
      setStep(2);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const input =
    "w-full rounded-lg border border-white/[0.08] bg-elev px-3 py-2.5 text-sm text-paper placeholder:text-mute/60 focus:outline-none focus:border-accent/60";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-panel p-6">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-base font-semibold">首次使用 · {step + 1} / 3</h2>
          <button type="button" onClick={p.onClose} aria-label="稍后设置" className="text-mute hover:text-paper">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mb-5 h-1 overflow-hidden rounded-full bg-elev">
          <div className="h-full bg-accent transition-all" style={{ width: `${((step + 1) / 3) * 100}%` }} />
        </div>

        {step === 0 && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-mute">粘贴 MoonTV / TVBox / LibreTV 订阅链接，一键导入片源。</p>
            <input value={subUrl} onChange={(e) => setSubUrl(e.target.value)} placeholder="https://…/config.json" className={input} />
            <button
              type="button"
              onClick={() => setSubUrl(PRESET)}
              className="rounded-lg border border-white/[0.08] bg-elev px-3 py-2 text-xs text-mute hover:text-paper"
            >
              使用精简预设 · LunaTV jingjian.json
            </button>
            {error && <p className="text-xs text-red-400">{error}</p>}
            <button
              type="button"
              disabled={busy}
              onClick={() => void doSync()}
              className="rounded-lg bg-accent py-2.5 text-sm font-semibold text-ink hover:bg-accent-h disabled:opacity-40"
            >
              {busy ? "导入中…" : "导入片源"}
            </button>
          </div>
        )}

        {step === 1 && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-mute">选填：站点名称与增强服务（Emby 请在服务端环境变量中配置）。</p>
            <input value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="站点名称（默认 FlashTV）" className={input} />
            <input value={danmu} onChange={(e) => setDanmu(e.target.value)} placeholder="弹幕 API 地址（选填）" className={input} />
            <input value={openlist} onChange={(e) => setOpenlist(e.target.value)} placeholder="OpenList 地址（选填）" className={input} />
            {error && <p className="text-xs text-red-400">{error}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStep(0)}
                className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-elev px-4 py-2.5 text-sm text-mute hover:text-paper"
              >
                <ChevronLeft className="h-4 w-4" /> 上一步
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveSite()}
                className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-accent py-2.5 text-sm font-semibold text-ink hover:bg-accent-h disabled:opacity-40"
              >
                保存并继续 <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="flex flex-col items-center gap-3 py-2 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/15">
              <Check className="h-6 w-6 text-accent" />
            </span>
            <p className="text-sm text-paper">已导入 {imported} 个片源，站点就绪。</p>
            <button
              type="button"
              onClick={() => {
                p.onDone();
                p.onClose();
              }}
              className="w-full rounded-lg bg-accent py-2.5 text-sm font-semibold text-ink hover:bg-accent-h"
            >
              开始观看
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
