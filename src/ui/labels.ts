import type { Tournament } from "@/data/types";

export const FORMAT: Record<Tournament["format"], string> = { ko: "K.-o.", groups_ko: "Gruppen + K.-o.", round_robin: "Jeder gegen Jeden" };

/** Name of a tournament's format; own set-ups with one group or fewer matches get a fitting one. */
export function formatName(t: Pick<Tournament, "format" | "plan">): string {
  if (t.plan && t.format === "groups_ko" && t.plan.groups === 1) return "Gruppe + K.-o.";
  if (t.plan && t.format === "round_robin" && t.plan.games !== null) return "Tabelle";
  return FORMAT[t.format];
}
