import { X } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../lib/api.js";

interface Props {
  open: boolean;
  onClose: () => void;
  onAuthed: (role: string) => void;
  hint?: string;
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
      const name = username.trim() || (mode === "login" ? "admin" : "");
      const r =
        mode === "login"
          ? await api.login(name, password)
          : await api.register(name, password, invite.trim());
      p.onAuthed(r.user.role);
      p.onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "登录失败");
    } finally {
      setBusy(false);
    }
  };

  const input =
    "w-full rounded-xl border border-white/[0.08] bg-[#0B0D12]/60 px-3 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#94A3B8]/60 focus:outline-none focus:border-amber-500/60";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#141720]/90 p-6 shadow-2xl backdrop-blur-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">{mode === "login" ? "登录" : "邀请码注册"}</h2>
          <button
            type="button"
            onClick={p.onClose}
            aria-label="关闭"
            className="rounded-lg p-1 text-[#94A3B8] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {p.hint && (
          <p className="mb-4 inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-medium text-[#F59E0B]">
            {p.hint}
          </p>
        )}
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-[#0B0D12]/60 p-1 text-sm">
          {(["login", "register"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-lg py-1.5 transition-colors ${
                mode === m ? "bg-white/[0.08] text-white" : "text-[#94A3B8] hover:text-white"
              }`}
            >
              {m === "login" ? "登录" : "邀请码注册"}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-3">
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="用户名（站长填 admin）"
            autoComplete="username"
            className={input}
          />
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="密码"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            onKeyDown={(e) => e.key === "Enter" && void submit()}
            className={input}
          />
          {mode === "register" && (
            <input
              value={invite}
              onChange={(e) => setInvite(e.target.value)}
              placeholder="邀请码"
              className={input}
            />
          )}
          {error && <p className="text-xs text-red-400">{error}</p>}
          <button
            type="button"
            disabled={busy || !password || (mode === "register" && !username.trim())}
            onClick={() => void submit()}
            className="rounded-xl bg-white py-2.5 text-sm font-semibold text-[#0B0D12] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {busy ? "请稍候…" : mode === "login" ? "登录" : "注册"}
          </button>
        </div>
      </div>
    </div>
  );
}
