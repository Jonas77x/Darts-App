/**
 * Computer opponents. A bot is not stored as a player: its id carries its
 * strength ("bot-60" plays a 60 average), so any game can name one.
 */
import type { Player } from "@/data/types";

const PREFIX = "bot-";

export const BOT_MIN = 20;
export const BOT_MAX = 120;

export function isBot(id: string | null | undefined): boolean {
  return !!id && id.startsWith(PREFIX);
}

export function botId(average: number): string {
  return `${PREFIX}${Math.round(average)}`;
}

export function botLevel(id: string): number {
  const n = Number(id.slice(PREFIX.length));
  return Number.isFinite(n) ? Math.min(BOT_MAX, Math.max(BOT_MIN, n)) : 50;
}

/** A word for the strength, shown next to the slider. */
export function botClass(average: number): string {
  if (average < 35) return "Anfänger";
  if (average < 50) return "Kneipenspieler";
  if (average < 65) return "Vereinsspieler";
  if (average < 80) return "Ligaspieler";
  if (average < 95) return "Top-Amateur";
  return "Profi";
}

export function botPlayer(id: string): Player {
  return { id, name: `Bot ${botLevel(id)}`, color: "#62d8e8", flag: "BOT", updatedAt: 0 };
}

/** Players by id that also knows every bot. */
export class PlayerMap extends Map<string, Player> {
  get(id: string): Player | undefined {
    return super.get(id) ?? (isBot(id) ? botPlayer(id) : undefined);
  }
}
