import { Copy, Ticket, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api.js";
import type { InviteCode, PublicUser } from "../lib/types.js";

export function AdminUsers() {
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [invites, setInvites] = useState<InviteCode[]>([]);
  const [role, setRole] = useState("guest");
  const [uses, setUses] = useState(1);

  const refresh = async (): Promise<void> => {
    const [u, i] = await Promise.all([api.users().catch(() => null), api.invites().catch(() => null)]);
    if (u) setUsers(u.users);
    if (i) setInvites(i.invites);
  };
  useEffect(() => {
    void refresh();
  }, []);

  const subUrl = (token: string): string => `${location.origin}/api/provide/tvbox?token=${token}`;
  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text).catch(() => undefined);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-white/[0.08] bg-panel p-4">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <Ticket className="h-4 w-4 text-accent" /> 生成邀请码
        </h3>
        <div className="flex flex-wrap gap-2">
          <select
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="rounded-lg border border-white/[0.08] bg-elev px-3 py-2 text-xs text-paper"
          >
            <option value="guest">guest</option>
            <option value="vip">vip</option>
            <option value="admin">admin</option>
          </select>
          <select
            value={uses}
            onChange={(e) => setUses(Number(e.target.value))}
            className="rounded-lg border border-white/[0.08] bg-elev px-3 py-2 text-xs text-paper"
          >
            <option value={1}>一次有效</option>
            <option value={10}>10 次有效</option>
            <option value={100}>100 次有效</option>
          </select>
          <button
            type="button"
            onClick={() => void api.createInvite(role, uses).then(() => void refresh())}
            className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-ink hover:bg-accent-h"
          >
            生成
          </button>
        </div>
        <div className="mt-3 flex flex-col gap-1.5">
          {invites.map((v) => (
            <div key={v.code} className="flex items-center gap-2 text-xs">
              <code className="rounded bg-elev px-2 py-1 text-paper">{v.code}</code>
              <span className="text-mute">
                {v.role} · {v.usedCount}/{v.maxUses}
              </span>
              <button
                type="button"
                onClick={() => void api.deleteInvite(v.code).then(() => void refresh())}
                aria-label={`删除邀请码 ${v.code}`}
                className="text-mute hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <h3 className="flex items-center gap-2 text-sm font-semibold text-mute">
        <Users className="h-4 w-4" /> 用户 · {users.length}
      </h3>
      {users.map((u) => (
        <div key={u.id} className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-panel px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm text-paper">
              {u.username} {u.disabled && <span className="text-red-400">· 已禁用</span>}
            </div>
            <div className="truncate text-[11px] text-mute">{u.role}</div>
          </div>
          <button
            type="button"
            onClick={() => copy(subUrl(u.subToken))}
            title="复制只读 TVBox 订阅链接"
            className="flex items-center gap-1 rounded-md border border-white/[0.08] bg-elev px-2 py-1 text-[11px] text-mute hover:text-paper"
          >
            <Copy className="h-3 w-3" /> TVBox
          </button>
          <button
            type="button"
            onClick={() => void api.updateUser(u.id, { disabled: !u.disabled }).then(() => void refresh())}
            className="rounded-md border border-white/[0.08] bg-elev px-2 py-1 text-[11px] text-mute hover:text-paper"
          >
            {u.disabled ? "启用" : "禁用"}
          </button>
          <button
            type="button"
            onClick={() => void api.deleteUser(u.id).then(() => void refresh())}
            aria-label={`删除用户 ${u.username}`}
            className="text-mute hover:text-red-400"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
