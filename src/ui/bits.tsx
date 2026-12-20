"use client";

import Link from "next/link";
import { initials } from "./colors";
import type { Player } from "@/data/types";

export function Badge({ player, size = 32 }: { player?: Player | null; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold text-white"
      style={{ width: size, height: size, fontSize: size * 0.38, background: player?.color ?? "#868e96" }}
    >
      {player?.photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- photos are small data URLs in a static export
        <img src={player.photo} alt="" className="h-full w-full object-cover" />
      ) : (
        initials(player?.name ?? "?")
      )}
    </span>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-[var(--a-radius)] bg-card ${className}`}>{children}</div>;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between px-1 pb-1.5 pt-4 text-[12px] font-bold uppercase tracking-[.08em] text-mut">
      <span>{children}</span>
      {right}
    </div>
  );
}

export function LiveTag() {
  return (
    <span className="inline-flex items-center gap-1 rounded-sm bg-live px-1.5 py-0.5 text-[11px] font-extrabold text-white">
      <span className="pulse">●</span> LIVE
    </span>
  );
}

type BtnProps = { children: React.ReactNode; onClick?: () => void; href?: string; kind?: "primary" | "plain" | "danger" | "dark"; disabled?: boolean; className?: string; type?: "button" | "submit" };

export function Button({ children, onClick, href, kind = "primary", disabled, className = "", type = "button" }: BtnProps) {
  const cls = `inline-flex min-h-[48px] items-center justify-center rounded-lg px-5 text-[17px] font-bold transition active:scale-[0.98] disabled:opacity-40 ${
    kind === "primary" ? "bg-acc text-acc-ink" : kind === "dark" ? "bg-[#111] text-acc" : kind === "danger" ? "bg-fill text-live" : "bg-fill text-ink"
  } ${className}`;
  if (href) return <Link href={href} transitionTypes={["nav-forward"]} className={cls}>{children}</Link>;
  return (
    <button type={type} className={cls} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-1 rounded-lg bg-fill p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={`min-h-[38px] rounded-md px-2 text-[14px] font-bold ${o.value === value ? "bg-card text-ink shadow-sm" : "text-mut"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Row({ children, href, onClick, className = "" }: { children: React.ReactNode; href?: string; onClick?: () => void; className?: string }) {
  const cls = `flex min-h-[48px] items-center gap-3 px-4 py-2.5 text-[17px] ${className}`;
  if (href) return <Link href={href} transitionTypes={["nav-forward"]} className={cls}>{children}</Link>;
  if (onClick) return <button onClick={onClick} className={`${cls} w-full text-left`}>{children}</button>;
  return <div className={cls}>{children}</div>;
}

export function Divider() {
  return <div className="ml-4 h-px bg-line" />;
}
