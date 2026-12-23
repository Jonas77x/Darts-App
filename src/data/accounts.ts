import type { Player } from "./types";

/**
 * Who may change a player (the database enforces the same rule):
 * - your own player (linked to your account)
 * - a guest you added; admins may change every guest
 * Players of other accounts can't be changed by anybody else.
 * Without accounts (local mode, one device) everything may be changed.
 */
export function canEditPlayer(p: Player, uid: string | null, isAdmin: boolean, online: boolean): boolean {
  if (!online) return true;
  if (!uid) return false;
  if (p.userId) return p.userId === uid;
  return isAdmin || p.createdBy === uid;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Another player with this name (two of them could not be told apart in any list). */
export function nameTaken(name: string, players: Player[], ownId?: string): boolean {
  return players.some((p) => p.id !== ownId && sameName(p.name, name));
}

/** The name itself, or "Ben 2", "Ben 3" ... if there is a Ben already. At most 20 characters, like the input fields. */
export function freeName(name: string, players: Player[]): string {
  const wish = name.trim();
  if (!nameTaken(wish, players)) return wish;
  for (let n = 2; ; n++) {
    const next = `${wish.slice(0, 19 - String(n).length).trim()} ${n}`;
    if (!nameTaken(next, players)) return next;
  }
}

const MESSAGES: [RegExp, string][] = [
  [/invalid login credentials/i, "E-Mail oder Passwort falsch."],
  [/user already registered|already been registered/i, "Mit dieser E-Mail gibt es schon ein Konto. Bitte anmelden."],
  [/password should be at least|password.*(short|length)/i, "Das Passwort ist zu kurz (mindestens 6 Zeichen)."],
  [/weak.?password|pwned|known to be weak/i, "Dieses Passwort ist zu leicht zu erraten. Bitte ein anderes nehmen."],
  [/unable to validate email|invalid.*email|email address .* is invalid/i, "Diese E-Mail-Adresse stimmt nicht."],
  [/email not confirmed/i, "Die E-Mail ist noch nicht bestätigt. Bitte gib Jonas Bescheid."],
  [/same.?password|different from the old/i, "Das neue Passwort muss anders sein als das alte."],
  [/rate limit|too many requests|security purposes/i, "Zu viele Versuche. Bitte kurz warten und nochmal probieren."],
  [/failed to fetch|network|load failed/i, "Keine Verbindung. Bitte Internet prüfen."],
];

export function germanAuthError(msg: string): string {
  for (const [re, de] of MESSAGES) if (re.test(msg)) return de;
  return msg;
}
