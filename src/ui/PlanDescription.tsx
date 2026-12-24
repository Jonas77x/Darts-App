"use client";

import type { Assumed, Understood } from "@/tournament/describe";
import { describePlan, gamesFit, MAX_GROUPS, playInCount, type Plan } from "@/tournament/plan";
import { roundName, type Structure } from "@/tournament/tournament";

const EXAMPLES: { label: string; text: string }[] = [
  { label: "Eine Gruppe, nicht jeder gegen jeden", text: "Eine Gruppe, jeder hat 4 Spiele. Danach K.-o. ab Viertelfinale, um den letzten Platz gibt es ein Entscheidungsspiel." },
  { label: "Liga mit Finale", text: "Jeder gegen jeden, danach spielen die ersten beiden das Finale. Finale best of 7." },
  { label: "Zwei Gruppen, Spiel um Platz 3", text: "2 Gruppen, jeder gegen jeden, die besten 2 jeder Gruppe kommen ins Halbfinale. Mit Spiel um Platz 3." },
];

const ASSUMED: Record<Assumed, string> = { groups: "die Zahl der Gruppen", games: "jeder gegen jeden", ko: "die Plätze in der K.-o.-Runde" };

/** Fourth choice below the three formats: describe the tournament in your own words. */
export function DescribeToggle({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={`flex min-h-[52px] items-center gap-3 rounded-lg px-3 text-left ${active ? "bg-acc text-acc-ink" : "bg-fill"}`}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
        <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" />
      </svg>
      <span>
        <span className="block text-[15px] font-bold leading-tight">Mit eigenen Worten beschreiben</span>
        <span className={`block text-[13px] leading-snug ${active ? "" : "text-mut"}`}>Die KI baut daraus euren Turnierplan</span>
      </span>
    </button>
  );
}

type Props = {
  text: string;
  onText: (t: string) => void;
  understood: Understood;
  plan: Plan;
  /** What was changed by hand since the last change of the text. */
  adjusted: Partial<Plan>;
  onAdjust: (p: Partial<Plan>) => void;
  structure: Structure | null;
  problem: string | null;
  /** Players the plan is made for. */
  count: number;
  /** Further things read from the text (game, match length, boards). */
  also: string[];
};

/** Text field, what was understood, and every part of it adjustable by hand. */
export function PlanDescription({ text, onText, understood: u, plan, adjusted, onAdjust, structure, problem, count, also }: Props) {
  const something = !u.empty || Object.keys(adjusted).length > 0;
  const assumed = u.assumed.filter((k) => !(k in adjusted));
  return (
    <div className="flex flex-col gap-3">
      <textarea
        value={text}
        onChange={(e) => onText(e.target.value)}
        // Grows with the text, so all of it stays in view.
        rows={Math.min(14, Math.max(5, Math.ceil(text.length / 32) + 1))}
        maxLength={800}
        aria-label="Beschreibung vom Turnier"
        placeholder="z. B. Wir sind 9 Spieler, eine Gruppe, jeder hat 4 Spiele. Danach K.-o. ab Viertelfinale, Platz 8 gegen 9 spielen ein Entscheidungsspiel."
        className="w-full resize-none rounded-lg bg-fill px-4 py-3 text-[17px] leading-snug outline-none ring-link focus:ring-2"
      />
      {text.trim() === "" && (
        <div className="flex flex-col gap-1.5">
          <span className="px-1 text-[13px] font-semibold text-mut">Oder mit einem Beispiel anfangen und ändern</span>
          {EXAMPLES.map((x) => (
            <button key={x.label} type="button" onClick={() => onText(x.text)} className="min-h-[44px] rounded-lg bg-fill px-3 text-left text-[15px] font-semibold">
              {x.label}
            </button>
          ))}
        </div>
      )}
      {text.trim() !== "" && !something && <Note>Daraus erkenne ich noch keinen Aufbau. Schreib zum Beispiel, wie viele Gruppen es gibt, wie viele Spiele jeder hat und ab wann K.-o. gespielt wird.</Note>}
      {u.cannot.map((c) => (
        <Note key={c}>{c}</Note>
      ))}
      {something && (
        <>
          <div aria-live="polite">
            {structure ? (
              <>
                <div className="px-1 pb-1 text-[13px] font-semibold text-mut">So habe ich es verstanden</div>
                <ul className="flex flex-col gap-1.5 px-1 text-[15px] leading-snug">
                  {[...describePlan(plan, structure), ...also].map((x) => (
                    <li key={x} className="flex gap-2">
                      <span aria-hidden="true" className="font-black text-link">
                        ✓
                      </span>
                      <span>{x}</span>
                    </li>
                  ))}
                </ul>
                {assumed.length > 0 && <p className="px-1 pt-2 text-[13px] leading-snug text-mut">Stand nicht im Text, deshalb selbst gewählt: {new Intl.ListFormat("de-DE").format(assumed.map((k) => ASSUMED[k]))}.</p>}
              </>
            ) : (
              problem && <Note>{problem}</Note>
            )}
          </div>
          {count >= 2 && <Adjust plan={plan} count={count} onAdjust={onAdjust} />}
        </>
      )}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-fill px-3 py-2.5 text-[14px] leading-snug">{children}</p>;
}

function Adjust({ plan, count, onAdjust }: { plan: Plan; count: number; onAdjust: (p: Partial<Plan>) => void }) {
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  const small = plan.groups > 0 ? Math.floor(count / plan.groups) : 0;
  const big = plan.groups > 0 ? Math.ceil(count / plan.groups) : 0;
  // Only numbers that work out for every group, then "everyone", then "everyone twice".
  const games = [...range(1, small - 2).filter((g) => gamesFit(small, g) && gamesFit(big, g)), "all", "twice"] as const;
  const gamesNow = plan.games ?? (plan.meets === 2 ? "twice" : "all");
  const playIns = playInCount(plan);

  const setGroups = (groups: number) => {
    // Several groups need a knockout afterwards.
    const ko = groups > 1 && plan.ko < 2 ? Math.min(count, groups * 2) : plan.ko;
    onAdjust({ groups, ko, ...(plan.pairs ? { pairs: undefined, playIns: 0 } : {}) });
  };
  return (
    <div className="flex flex-col divide-y divide-line border-t border-line">
      <Stepper label="Gruppen" value={plan.groups} options={range(0, Math.min(MAX_GROUPS, Math.floor(count / 2)))} show={(g) => (g === 0 ? "Keine" : String(g))} onChange={setGroups} />
      {plan.groups > 0 && (
        <>
          <Stepper
            label="Spiele pro Spieler"
            value={gamesNow}
            options={[...games]}
            show={(g) => (g === "all" ? "Gegen alle" : g === "twice" ? "2× alle" : String(g))}
            onChange={(g) => onAdjust(typeof g === "number" ? { games: g, meets: 1 } : { games: null, meets: g === "twice" ? 2 : 1 })}
          />
          <Stepper
            label="In der K.-o.-Runde"
            hint={plan.ko >= 2 ? `Beginnt mit: ${roundName(Math.ceil(Math.log2(plan.ko)))}` : "Die Tabelle entscheidet"}
            value={plan.ko}
            options={[...(plan.groups === 1 ? [0] : []), ...range(2, count)]}
            show={(k) => (k === 0 ? "Keine" : String(k))}
            onChange={(ko) => onAdjust({ ko, pairs: undefined, playIns: Math.min(playIns, ko, count - ko) })}
          />
          {plan.ko >= 2 && <Stepper label="Entscheidungsspiele" hint="Um die letzten Plätze in der K.-o.-Runde" value={playIns} options={range(0, Math.min(plan.ko, count - plan.ko))} show={String} onChange={(p) => onAdjust({ playIns: p, pairs: undefined })} />}
        </>
      )}
      {(plan.groups === 0 ? count : plan.ko) >= 4 && (
        <label className="flex min-h-[52px] items-center justify-between gap-3 px-1 text-[16px]">
          Spiel um Platz 3
          <input type="checkbox" checked={plan.third} onChange={(e) => onAdjust({ third: e.target.checked })} className="h-6 w-6 accent-[var(--a-link)]" />
        </label>
      )}
    </div>
  );
}

/** Minus and plus through a list of choices. A value that is not in the list moves to the nearest one. */
function Stepper<T extends string | number>({ label, hint, value, options, show, onChange }: { label: string; hint?: string; value: T; options: readonly T[]; show: (v: T) => string; onChange: (v: T) => void }) {
  const at = options.indexOf(value);
  const lower = at >= 0 ? options[at - 1] : options.filter((o) => typeof o === "number" && typeof value === "number" && o < value).at(-1);
  const higher = at >= 0 ? options[at + 1] : options.find((o) => typeof value !== "number" || typeof o !== "number" || o > value);
  const button = (to: T | undefined, sign: string, name: string) => (
    <button type="button" disabled={to === undefined} onClick={() => to !== undefined && onChange(to)} aria-label={`${label}: ${name}`} className="h-11 w-11 rounded-lg bg-fill text-[22px] font-bold leading-none disabled:opacity-35">
      {sign}
    </button>
  );
  return (
    <div className="flex min-h-[60px] items-center justify-between gap-2 px-1 py-2">
      <span className="min-w-0 text-[16px] leading-tight">
        {label}
        {hint && <span className="block pt-0.5 text-[13px] leading-snug text-mut">{hint}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {button(lower, "−", "weniger")}
        <span className="num min-w-[72px] text-center text-[16px] font-bold">{show(value)}</span>
        {button(higher, "+", "mehr")}
      </span>
    </div>
  );
}
