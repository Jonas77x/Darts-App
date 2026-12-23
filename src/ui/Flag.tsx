/** Small flags drawn with CSS (no images, works everywhere, also on Windows). */
const H = (a: string, b: string, c: string) => `linear-gradient(${a} 0 33.4%, ${b} 0 66.7%, ${c} 0)`;
const V = (a: string, b: string, c: string) => `linear-gradient(90deg, ${a} 0 33.4%, ${b} 0 66.7%, ${c} 0)`;
const CROSS = (bg: string, fg: string, w = "20%") =>
  `linear-gradient(${fg}, ${fg}) center / 100% ${w} no-repeat, linear-gradient(${fg}, ${fg}) center / ${w} 100% no-repeat, ${bg}`;

export const FLAGS: Record<string, { label: string; code: string; bg: string }> = {
  DE: { label: "Deutschland", code: "GER", bg: H("#000", "#dd0000", "#ffce00") },
  AT: { label: "Österreich", code: "AUT", bg: H("#c8102e", "#fff", "#c8102e") },
  CH: { label: "Schweiz", code: "SUI", bg: CROSS("#da291c", "#fff", "22%") },
  NL: { label: "Niederlande", code: "NED", bg: H("#ae1c28", "#fff", "#21468b") },
  BE: { label: "Belgien", code: "BEL", bg: V("#000", "#fdda24", "#ef3340") },
  ENG: { label: "England", code: "ENG", bg: CROSS("#fff", "#ce1124") },
  IE: { label: "Irland", code: "IRL", bg: V("#169b62", "#fff", "#ff883e") },
  FR: { label: "Frankreich", code: "FRA", bg: V("#0055a4", "#fff", "#ef4135") },
  IT: { label: "Italien", code: "ITA", bg: V("#009246", "#fff", "#ce2b37") },
  ES: { label: "Spanien", code: "ESP", bg: "linear-gradient(#aa151b 0 25%, #f1bf00 0 75%, #aa151b 0)" },
  PL: { label: "Polen", code: "POL", bg: "linear-gradient(#fff 0 50%, #dc143c 0)" },
  UA: { label: "Ukraine", code: "UKR", bg: "linear-gradient(#0057b7 0 50%, #ffd700 0)" },
  TR: { label: "Türkei", code: "TUR", bg: "#e30a17" },
  HR: { label: "Kroatien", code: "CRO", bg: H("#ff0000", "#fff", "#171796") },
};

const BOT = { label: "Computer", code: "BOT", bg: "repeating-linear-gradient(90deg, #62d8e8 0 3px, #1c1f26 0 5px)" };

export function Flag({ code, showCode = true, onLight = false, big = false }: { code?: string | null; showCode?: boolean; /** On a white name panel: dark country code. */ onLight?: boolean; big?: boolean }) {
  const f = code === "BOT" ? BOT : (FLAGS[code ?? "DE"] ?? FLAGS.DE);
  return (
    <span className={`inline-flex flex-col items-center gap-px font-bold leading-none tracking-wide ${big ? "text-[10px]" : "text-[8px]"} ${onLight ? "text-[#1c1f26]" : "text-plate-mut"}`} title={f.label}>
      <i aria-hidden="true" className={`block rounded-[1px] ${big ? "h-[19px] w-[30px]" : "h-[14px] w-[22px]"} ${onLight ? "shadow-[0_0_0_0.5px_rgba(0,0,0,0.25)]" : "shadow-[0_0_0_0.5px_rgba(255,255,255,0.3)]"}`} style={{ background: f.bg }} />
      {showCode && <span className="flag-code">{f.code}</span>}
    </span>
  );
}
