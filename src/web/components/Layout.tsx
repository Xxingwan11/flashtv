import { Clapperboard, Film, Home, LogIn, LogOut, Search, Settings } from "lucide-react";
import { useState, type ReactNode } from "react";

export type Tab = "home" | "movies" | "series" | "anime" | "search" | "player" | "admin";

interface Props {
  tab: Tab;
  siteName: string;
  announcement: string;
  isAdmin: boolean;
  role: string;
  onTab: (t: Tab) => void;
  onSearch: (q: string) => void;
  onLogin: () => void;
  onLogout: () => void;
  children: ReactNode;
}

const desktopLinks: { id: Tab; label: string }[] = [
  { id: "home", label: "首页" },
  { id: "movies", label: "电影" },
  { id: "series", label: "剧集" },
  { id: "anime", label: "动漫" },
];

export function Layout(p: Props) {
  const [q, setQ] = useState("");
  const go = (): void => {
    if (q.trim()) p.onSearch(q.trim());
  };
  const activeTop = (id: Tab): boolean =>
    p.tab === id || (id === "home" && p.tab === "player") || (id === "movies" && p.tab === "player");

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-[#0B0D12] text-[#F8FAFC]">
      <header className="sticky top-0 z-40 h-16 border-b border-white/[0.06] bg-[#0B0D12]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-[1440px] items-center gap-3 px-4 md:gap-5 md:px-8">
          <button
            type="button"
            onClick={() => p.onTab("home")}
            className="flex shrink-0 items-center gap-2"
            aria-label="FlashTV 首页"
          >
            <Clapperboard className="h-5 w-5 text-[#F59E0B]" />
            <span className="text-[15px] font-bold tracking-tight">{p.siteName}</span>
          </button>

          <nav className="hidden items-center gap-1 md:flex" aria-label="主导航">
            {desktopLinks.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => p.onTab(l.id)}
                className={`relative rounded-lg px-3 py-2 text-sm transition-colors ${
                  activeTop(l.id) ? "text-white" : "text-[#94A3B8] hover:text-white"
                }`}
              >
                {l.label}
                {activeTop(l.id) && (
                  <span className="absolute inset-x-3 -bottom-[13px] h-0.5 rounded-full bg-[#F59E0B]" aria-hidden />
                )}
              </button>
            ))}
            {p.isAdmin && (
              <button
                type="button"
                onClick={() => p.onTab("admin")}
                className={`relative rounded-lg px-3 py-2 text-sm transition-colors ${
                  p.tab === "admin" ? "text-white" : "text-[#94A3B8] hover:text-white"
                }`}
              >
                管理
                {p.tab === "admin" && (
                  <span className="absolute inset-x-3 -bottom-[13px] h-0.5 rounded-full bg-[#F59E0B]" aria-hidden />
                )}
              </button>
            )}
          </nav>

          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 md:max-w-md">
            <div className="hidden w-full max-w-[220px] items-center rounded-full border border-white/[0.08] bg-white/[0.06] transition-colors focus-within:border-amber-500/60 sm:flex lg:max-w-[260px]">
              <Search className="ml-3 h-4 w-4 shrink-0 text-[#94A3B8]" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && go()}
                placeholder="搜索影片、剧集…"
                aria-label="搜索"
                className="w-full bg-transparent px-2 py-2 text-sm outline-none placeholder:text-[#94A3B8]/60"
              />
            </div>
            {p.role ? (
              <button
                type="button"
                onClick={p.onLogout}
                className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.06] px-3 py-1.5 text-xs text-[#94A3B8] hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="max-w-[72px] truncate">{p.role}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={p.onLogin}
                className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.06] px-3 py-1.5 text-xs text-[#94A3B8] hover:text-white"
              >
                <LogIn className="h-3.5 w-3.5" /> 登录
              </button>
            )}
          </div>
        </div>
      </header>

      {p.announcement && p.tab !== "player" && (
        <div className="mx-auto flex w-full max-w-[1440px] justify-center px-4 pt-3 md:px-8">
          <span className="max-w-full truncate rounded-full border border-white/[0.08] bg-[#141720] px-4 py-1.5 text-xs text-[#94A3B8]">
            {p.announcement}
          </span>
        </div>
      )}

      <main className="min-w-0 flex-1 pb-24 md:pb-10">{p.children}</main>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[#141720]/95 pb-safe backdrop-blur-xl md:hidden"
        aria-label="底部导航"
      >
        <div className={`grid w-full ${p.isAdmin ? "grid-cols-4" : "grid-cols-3"}`}>
          <TabButton
            active={p.tab === "home" || p.tab === "player"}
            onClick={() => p.onTab("home")}
            icon={<Home className="h-5 w-5" />}
            label="首页"
          />
          <TabButton
            active={p.tab === "movies" || p.tab === "series" || p.tab === "anime"}
            onClick={() => p.onTab("movies")}
            icon={<Film className="h-5 w-5" />}
            label="分类"
          />
          <TabButton
            active={p.tab === "search"}
            onClick={() => p.onTab("search")}
            icon={<Search className="h-5 w-5" />}
            label="搜索"
          />
          {p.isAdmin && (
            <TabButton
              active={p.tab === "admin"}
              onClick={() => p.onTab("admin")}
              icon={<Settings className="h-5 w-5" />}
              label="管理"
            />
          )}
        </div>
      </nav>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-w-0 flex-col items-center gap-1 py-2.5 text-[11px] ${
        active ? "text-[#F59E0B]" : "text-[#94A3B8]"
      }`}
    >
      {icon}
      <span className="truncate">{label}</span>
    </button>
  );
}
