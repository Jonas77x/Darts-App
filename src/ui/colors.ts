/** Badge colours for players: distinct, readable with white text in light and dark mode. */
export const PLAYER_COLORS = ["#e8590c", "#5f3dc4", "#1971c2", "#2f9e44", "#c2255c", "#0c8599", "#e67700", "#7048e8", "#d6336c", "#495057"];

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
