import type { Badge } from "@/game/badges";

const RING: Record<Badge["tier"], string> = { bronze: "#c98a4b", silber: "#c9ced8", gold: "#ffe100" };

/** A round medal for a badge: tier colour as ring, short mark in the middle. Locked = grey. */
export function Medal({ badge, locked = false, size = 56 }: { badge: Badge; locked?: boolean; size?: number }) {
  const ring = locked ? "#4a4f5a" : RING[badge.tier];
  return (
    <span
      aria-hidden="true"
      className={`grit relative inline-flex shrink-0 items-center justify-center rounded-full bg-plate ${locked ? "opacity-45" : ""}`}
      style={{ width: size, height: size, boxShadow: `inset 0 0 0 ${Math.max(3, size / 14)}px ${ring}` }}
    >
      <span className={`num relative font-black leading-none ${locked ? "text-plate-mut" : "chalk chalkw"}`} style={{ fontSize: size * (badge.mark.length > 3 ? 0.22 : 0.3) }}>
        {badge.mark}
      </span>
    </span>
  );
}

/** Row of small medals with titles, e.g. on the result screen. */
export function BadgeChips({ badges }: { badges: Badge[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {badges.map((b) => (
        <span key={b.id} className="flex items-center gap-2 rounded-full bg-card py-1 pl-1 pr-3">
          <Medal badge={b} size={32} />
          <span className="text-[13px] font-bold">{b.title}</span>
        </span>
      ))}
    </div>
  );
}
