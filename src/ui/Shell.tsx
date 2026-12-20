"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, ViewTransition } from "react";
import { Gate } from "./Gate";
import { Tour } from "./Tour";

export type ThemePref = "auto" | "light" | "dark";
const THEME_KEY = "darts.theme.v1";

export function loadThemePref(): ThemePref {
  if (typeof localStorage === "undefined") return "auto";
  const v = localStorage.getItem(THEME_KEY);
  return v === "light" || v === "dark" ? v : "auto";
}

export function saveThemePref(p: ThemePref) {
  localStorage.setItem(THEME_KEY, p);
  window.dispatchEvent(new Event("darts-theme"));
}

function useTheme(): "light" | "dark" {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const p = loadThemePref();
      const t = p === "auto" ? (mq.matches ? "dark" : "light") : p;
      setTheme(t);
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#0c0e12" : "#e9ebef");
    };
    apply();
    mq.addEventListener("change", apply);
    window.addEventListener("darts-theme", apply);
    return () => {
      mq.removeEventListener("change", apply);
      window.removeEventListener("darts-theme", apply);
    };
  }, []);
  return theme;
}

const TABS = [
  { href: "/", label: "Heute", icon: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /></> },
  { href: "/turnier/", label: "Turnier", icon: <path d="M3 5h5v4H3zM3 15h5v4H3zM8 7h3v10H8M11 12h4M15 10h6v4h-6z" /> },
  { href: "/rangliste/", label: "Rangliste", icon: <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" /> },
  { href: "/profil/", label: "Profil", icon: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></> },
];

export function AppRoot({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <div className="app" data-theme={theme}>
      <Gate>
        {children}
        <Tour />
      </Gate>
    </div>
  );
}

/** Directions for page changes: "nav-forward" slides the new page in from the right, "nav-back" from the left. */
export type NavType = "nav-forward" | "nav-back";

const SLIDES = { "nav-forward": "nav-forward", "nav-back": "nav-back", default: "none" } as const;

/** Page that slides in and out when a navigation carries a direction. It must be the outermost element of the page, or React does not animate it. */
function Page({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition enter={SLIDES} exit={SLIDES} default="none">
      {children}
    </ViewTransition>
  );
}

function tabIndex(path: string): number {
  if (path.startsWith("/einstellungen")) return 3;
  return TABS.findIndex((t) => (t.href === "/" ? path === "/" : path.startsWith(t.href)));
}

/** Wipe left or right on a main tab to go to the neighbouring tab. */
function useTabSwipe(path: string) {
  const router = useRouter();
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  const root = TABS.some((t) => t.href === path);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    // Leave room for the system's edge gestures and for things that scroll sideways.
    const scroller = (e.target as HTMLElement).closest("[data-hscroll], .overflow-x-auto, .bracket, input, select, textarea");
    start.current = !root || e.touches.length > 1 || scroller || t.clientX < 24 || t.clientX > window.innerWidth - 24 ? null : { x: t.clientX, y: t.clientY, t: Date.now() };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2 || Date.now() - s.t > 700) return;
    const i = tabIndex(path);
    const next = TABS[i + (dx < 0 ? 1 : -1)];
    if (next) router.push(next.href, { transitionTypes: [dx < 0 ? "nav-forward" : "nav-back"] });
  };
  return { onTouchStart, onTouchEnd };
}

/** Page frame with the tab bar. `bare` hides the tab bar (scoring screen). */
export function Shell({ children, bare = false }: { children: React.ReactNode; bare?: boolean }) {
  const path = usePathname() ?? "/";
  const swipe = useTabSwipe(path);
  if (bare)
    return (
      <Page>
        <div className="shell">{children}</div>
      </Page>
    );
  const current = tabIndex(path);
  return (
    <Page>
      <div className="shell">
        <main className="shell-main" {...swipe}>
          {children}
        </main>
        <nav className="shell-nav" aria-label="Hauptmenü" style={{ viewTransitionName: "tabbar" }}>
        {TABS.map((t, i) => {
          const active = i === current;
          return (
            <Link
              key={t.href}
              href={t.href}
              transitionTypes={active ? undefined : [i > current ? "nav-forward" : "nav-back"]}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${active ? "on" : ""}`}
            >
              <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                {t.icon}
              </svg>
              {t.label}
            </Link>
          );
        })}
        </nav>
      </div>
    </Page>
  );
}

/** Page title as a yellow broadcast bar (like a TV results board). */
export function PageHeader({ title, sub, right }: { title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="pb-3 pt-[max(calc(env(safe-area-inset-top)+10px),18px)]">
      <div className="slide flex items-stretch bg-acc text-acc-ink">
        <span aria-hidden="true" className="w-[max(env(safe-area-inset-left),16px)] shrink-0 bg-[#111] [clip-path:polygon(0_0,100%_0,60%_100%,0_100%)] sm:w-10" />
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 py-2 pl-3 pr-[max(env(safe-area-inset-right),16px)]">
          <div className="min-w-0">
            {sub && <div className="truncate text-[11px] font-bold uppercase tracking-wide">{sub}</div>}
            <h1 className="chalk truncate text-[26px] font-black uppercase leading-tight tracking-[.01em]">{title}</h1>
          </div>
          {right}
        </div>
      </div>
    </header>
  );
}
