import { Clapperboard, Home, Search, Settings } from "lucide-react";
import type { ReactNode } from "react";

export type Tab = "home" | "search" | "player" | "admin";

interface Props {
  tab: Tab;
  siteName: string;
  announcement: string;
  isAdmin: boolean;
  onTab: (t: Tab) => void;
  onSearchFocus: () => void;
  children: ReactNode;
}

const tabs: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: "home", label: "首页", icon: Home },
  { id: "search", label: "搜索", icon: Search },
  { id: "admin", label: "管理", icon: Settings },
];

export function Layout(p: Props) {
  return (
    <div className="min-h-screen overflow-x-hidden bg-ink text-paper">
      <div className="mx-auto flex min-h-screen w-full max-w-[1680px]">
        <aside className="hidden w-[220px] shrink-0 flex-col border-r border-white/[0.08] bg-panel/60 md:flex">
          <div className="flex items-center gap-2 px-5 pt-6 pb-2">
            <Clapperboard className="h-5 w-5 text-accent" />
            <span className="text-[15px] font-semibold tracking-wide">{p.siteName}</span>
          </div>
          <nav className="mt-4 flex flex-col gap-1 px-3">
            {tabs.map((t) => {
              if (t.id === "admin" && !p.isAdmin) return null;
              const Icon = t.icon;
              const active = p.tab === t.id || (t.id === "home" && p.tab === "player");
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => (t.id === "search" ? p.onSearchFocus() : p.onTab(t.id))}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${
                    active ? "bg-elev text-paper" : "text-mute hover:bg-elev/60 hover:text-paper"
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? "text-accent" : ""}`} />
                  {t.label}
                </button>
              );
            })}
          </nav>
          <div className="mt-auto px-5 py-4 text-[11px] text-mute">FlashTV · Dark Cinema</div>
        </aside>

        <main className="min-w-0 flex-1 pb-24 md:pb-10">
          {p.announcement && p.tab !== "player" && (
            <div className="mx-4 mt-4 flex justify-center md:mx-8">
              <span className="max-w-full truncate rounded-full border border-white/[0.08] bg-panel px-4 py-1.5 text-xs text-mute">
                {p.announcement}
              </span>
            </div>
          )}
          <div className="px-4 md:px-8">{p.children}</div>
        </main>
      </div>

      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-white/[0.08] bg-panel/95 backdrop-blur md:hidden">
        <div className={`pb-safe grid ${p.isAdmin ? "grid-cols-3" : "grid-cols-2"}`}>
          {tabs.map((t) => {
            if (t.id === "admin" && !p.isAdmin) return null;
            const Icon = t.icon;
            const active = p.tab === t.id || (t.id === "home" && p.tab === "player");
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => (t.id === "search" ? p.onSearchFocus() : p.onTab(t.id))}
                className={`flex flex-col items-center gap-1 py-2.5 text-[11px] ${
                  active ? "text-accent" : "text-mute"
                }`}
              >
                <Icon className="h-5 w-5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
