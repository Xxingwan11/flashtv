import { X } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../lib/api.js";

interface Props {
  open: boolean;
  onClose: () => void;
  onAuthed: (role: string) => void;
}

export function AuthModal(p: Props) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!p.open) return null;

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError("");
    try {
      const r =
        mode === "login"
          ? await api.login(username.trim(), password)
          : await api.register(username.trim(), password, invite.trim());
      p.onAuthed(r.user.role);
      p.onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "登录失败");
    } finally {
      setBusy(false);
    }
  };

  const input =
    "w-full rounded-lg border border-white/[0.08] bg-elev px-3 py-2.5 text-sm text-paper placeholder:text-mute/60 focus:outline-none focus:border-accent/60";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-panel p-6">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-base font-semibold">{mode === "login" ? "登录" : "注册"}</h2>
          <button type="button" onClick={p.onClose} aria-label="关闭" className="text-mute hover:text-paper">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-elev p-1 text-sm">
          {(["login", "register"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-md py-1.5 ${mode === m ? "bg-panel text-paper" : "text-mute"}`}
            >
              {m === "login" ? "登录" : "邀请码注册"}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-3">
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="用户名" className={input} />
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="密码"
            type="password"
            onKeyDown={(e) => e.key === "Enter" && void submit()}
            className={input}
          />
          {mode === "register" && (
            <input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="邀请码" className={input} />
          )}
          {error && <p className="text-xs text-red-400">{error}</p>}
          <button
            type="button"
            disabled={busy || !username.trim() || !password}
            onClick={() => void submit()}
            className="rounded-lg bg-accent py-2.5 text-sm font-semibold text-ink hover:bg-accent-h disabled:opacity-40"
          >
            {busy ? "请稍候…" : mode === "login" ? "登录" : "注册"}
          </button>
        </div>
      </div>
    </div>
  );
}
