"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { Game } from "@/data/types";
import { DEFAULT_SETTINGS } from "@/game/x01";
import { MODE_INFO, MODE_LABEL, playMode, type GameMode, type ModeOptions } from "@/game/modes";
import { analyse, average, checkoutRate, first9, tips, type Analysis, type Tip } from "@/game/training";
import { fmtAvg, fmtPct } from "@/game/stats";
import { newFreeGame } from "@/logic/evening";
import { Button, Card } from "@/ui/bits";
import { Heatmap } from "@/ui/Heatmap";
import { Medal } from "@/ui/Medal";
import { BADGES, factsFor } from "@/game/badges";
import { OpenGames } from "@/ui/OpenGames";
import { PageHeader, Shell } from "@/ui/Shell";
import { CountChoice } from "@/ui/ViewSettings";

type DrillId = "bobs27" | "score99" | "doubles" | "nine";

const DRILLS: { id: DrillId; title: string; text: string; mode: GameMode; opts: ModeOptions; better: "high" | "low"; unit: string }[] = [
  { id: "bobs27", title: "Bob's 27", text: MODE_INFO.bobs27, mode: "bobs27", opts: {}, better: "high", unit: "Punkte" },
  { id: "score99", title: "99 Darts auf die 20", text: MODE_INFO.score99, mode: "score99", opts: {}, better: "high", unit: "Punkte" },
  { id: "nine", title: MODE_LABEL.nine, text: MODE_INFO.nine, mode: "nine", opts: {}, better: "high", unit: "ausgecheckt" },
  { id: "doubles", title: "Doppel-Runde", text: "D1 bis D20 und Bull der Reihe nach, nur Doppel zählen. Je weniger Darts, desto besser.", mode: "atc", opts: { atcDoubles: true }, better: "low", unit: "Darts" },
];

function drillOf(g: Game): DrillId | null {
  if (g.mode === "bobs27" || g.mode === "score99" || g.mode === "nine") return g.mode;
  if (g.mode === "atc" && g.modeOpts?.atcDoubles) return "doubles";
  return null;
}

/** Result of a finished drill: points, or darts for the doubles round. */
function drillValue(g: Game): number | null {
  if (!g.result || !g.mode || g.mode === "x01") return null;
  const m = playMode(g.mode, g.modeOpts ?? {}, g.settings.legsToWin, g.players.length, g.turns, g.starter);
  const s = m.leg;
  if (s.kind === "score") return s.score[0];
  if (s.kind === "nine") return s.best;
  if (s.kind === "atc") return m.legs.flatMap((l) => l.turns).reduce((x, t) => x + t.darts.length, 0);
  return null;
}

export default function TrainingPage() {
  const { store, meId } = useApp();
  const router = useRouter();
  const games = useColl("games");
  // Training is personal: always the player of this account (or of this phone).
  const me = meId;
  const a = useMemo(() => (me && games ? analyse(games, me) : null), [games, me]);
  const tipList = useMemo(() => (a ? tips(a) : []), [a]);
  const tournaments = useColl("tournaments");
  const facts = useMemo(() => (me && games ? factsFor(me, games, tournaments ?? []) : null), [me, games, tournaments]);
  const results = useMemo(() => {
    const r = new Map<DrillId, { best: number; last: number; count: number }>();
    if (!me || !games) return r;
    const mine = games.filter((g) => g.players.length === 1 && g.players[0] === me && g.result).sort((x, y) => (x.finishedAt ?? 0) - (y.finishedAt ?? 0));
    for (const g of mine) {
      const id = drillOf(g);
      const v = drillValue(g);
      if (!id || v === null) continue;
      const better = DRILLS.find((d) => d.id === id)!.better;
      const prev = r.get(id);
      r.set(id, { best: prev ? (better === "high" ? Math.max(prev.best, v) : Math.min(prev.best, v)) : v, last: v, count: (prev?.count ?? 0) + 1 });
    }
    return r;
  }, [games, me]);

  const start = (id: DrillId) => {
    if (!me) return;
    const d = DRILLS.find((x) => x.id === id)!;
    const g = newFreeGame([me], { ...DEFAULT_SETTINGS, legsToWin: 1, setsToWin: 0 }, d.mode, d.opts);
    void store.put("games", g).catch(() => {});
    router.push(`/spiel/?id=${g.id}`);
  };

  return (
    <Shell>
      <PageHeader title="Training" sub="Heatmap, Quoten, Tipps und Übungen" />
      <div className="page safe-x mx-auto flex w-full max-w-[720px] flex-col gap-3 pb-10 wide:gap-4">
        {!me ? (
          <Card className="flex flex-col gap-3 p-5">
            <p>Leg im Profil fest, wer du bist. Dann siehst du hier dein Training.</p>
            <Button href="/profil/">Zum Profil</Button>
          </Card>
        ) : (
          <>
            <OpenGames drills />
            {facts && <Badges facts={facts} />}

            <Section title="Übungen">
              <div className="mb-2.5">
                <CountChoice />
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                {DRILLS.map((d) => {
                  const r = results.get(d.id);
                  return (
                    <div key={d.id} className="up flex flex-col gap-2 rounded-[10px] bg-card p-3.5">
                      <div className="text-[17px] font-extrabold">{d.title}</div>
                      <p className="flex-1 text-[13px] leading-snug text-mut">{d.text}</p>
                      <div className="num text-[13px] font-semibold">{r ? `Bestwert ${r.best} ${d.unit} · zuletzt ${r.last}` : "Noch nicht gespielt"}</div>
                      <Button onClick={() => start(d.id)} className="!min-h-[44px] uppercase tracking-wide">
                        Starten
                      </Button>
                    </div>
                  );
                })}
              </div>
            </Section>

            {a && a.darts > 0 && <Numbers a={a} />}

            {/* Landscape: heatmap left, tips and quotas right. */}
            <div className="contents wide:grid wide:grid-cols-2 wide:items-start wide:gap-4">
              {a && a.darts > 0 && (
                <div className="order-1 wide:order-none">
                  <Section title="Heatmap">
                    <Heatmap fields={a.fields} total={a.darts} />
                  </Section>
                </div>
              )}
              <div className={`contents wide:flex wide:min-w-0 wide:flex-col wide:gap-3 ${a && a.darts > 0 ? "" : "wide:col-span-2"}`}>
                <Section title="Tipps für dich">
                  <div className="flex flex-col gap-2.5">
                    {tipList.map((t) => (
                      <TipCard key={t.title} tip={t} onDrill={start} />
                    ))}
                  </div>
                </Section>
                {a && a.darts > 0 && (
                  <div className="order-2 flex flex-col gap-3 wide:order-none">
                    {a.bed.darts >= 10 && <Bed a={a} />}
                    {a.doubles.length > 0 && <Doubles a={a} />}
                    <p className="px-1 text-[12px] text-mut">Ausgewertet: {a.games} {a.games === 1 ? "Spiel" : "Spiele"} (501 und Co.) mit {a.darts} Darts.</p>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}

function Badges({ facts }: { facts: NonNullable<ReturnType<typeof factsFor>> }) {
  const [open, setOpen] = useState(false);
  const earned = BADGES.filter((b) => b.earned(facts));
  const list = open ? BADGES : earned.slice(-8);
  return (
    <Section title={`Abzeichen · ${earned.length} von ${BADGES.length}`}>
      <div className="rounded-[10px] bg-card p-3">
        {list.length === 0 && <p className="px-1 pb-2 text-[14px] text-mut">Noch keins. Das erste gibt es für den ersten Sieg.</p>}
        <div className={open ? "flex flex-col gap-2.5" : "grid grid-cols-4 gap-2 sm:grid-cols-8"}>
          {list.map((b) => {
            const has = b.earned(facts);
            return open ? (
              <div key={b.id} className="flex items-center gap-3">
                <Medal badge={b} locked={!has} size={46} />
                <span className="min-w-0 flex-1">
                  <span className={`block text-[15px] font-bold ${has ? "" : "text-mut"}`}>{b.title}</span>
                  <span className="block text-[13px] leading-snug text-mut">
                    {b.text}
                    {!has && b.progress ? ` · ${b.progress(facts)}` : ""}
                  </span>
                </span>
              </div>
            ) : (
              <div key={b.id} className="flex flex-col items-center gap-1 text-center">
                <Medal badge={b} />
                <span className="line-clamp-2 text-[11px] font-semibold leading-tight">{b.title}</span>
              </div>
            );
          })}
        </div>
        <button onClick={() => setOpen(!open)} className="mt-2 min-h-[40px] w-full text-[14px] font-bold text-link">
          {open ? "Weniger zeigen" : "Alle Abzeichen ansehen"}
        </button>
      </div>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <div className="px-1 pt-2 text-[12px] font-bold uppercase tracking-[.08em] text-mut">{title}</div>
      {children}
    </section>
  );
}

function Numbers({ a }: { a: Analysis }) {
  const tiles = [
    ["Average", fmtAvg(average(a.stats))],
    ["First 9", fmtAvg(first9(a.stats))],
    ["Checkout-Quote", a.stats.checkoutAttempts ? fmtPct(checkoutRate(a.stats)) : "–"],
    ["180er", String(a.stats.t180)],
  ];
  return (
    <Section title="Deine Zahlen">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {tiles.map(([label, value]) => (
          <div key={label} className="plate grit flex">
            <span className="w-1.5 shrink-0 bg-cy" />
            <div className="relative px-3 py-2.5">
              <div className="text-[10px] font-extrabold tracking-[.08em] text-cy">{label.toUpperCase()}</div>
              <div className="num chalk chalkw text-[28px] font-extrabold leading-tight">{value}</div>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function TipCard({ tip, onDrill }: { tip: Tip; onDrill: (id: DrillId) => void }) {
  const drill = tip.drill ? DRILLS.find((d) => d.id === tip.drill) : null;
  return (
    <div className="up flex overflow-hidden rounded-[10px] bg-card">
      <span className="w-1.5 shrink-0 bg-hi" />
      <div className="flex flex-col gap-1.5 px-3.5 py-3">
        <div className="text-[16px] font-extrabold">{tip.title}</div>
        <p className="text-[14px] leading-snug text-mut">{tip.text}</p>
        {drill && (
          <button onClick={() => onDrill(drill.id)} className="self-start text-[14px] font-bold text-link">
            Übung: {drill.title} ›
          </button>
        )}
      </div>
    </div>
  );
}

/** Where scoring darts (at 100 or more left) go: treble, single, the two neighbours, elsewhere. */
function Bed({ a }: { a: Analysis }) {
  const b = a.bed;
  const rows: [string, number][] = [
    [`Triple ${b.target}`, b.treble],
    [`Single ${b.target}`, b.single],
    [`${b.leftField} (links)`, b.left],
    [`${b.rightField} (rechts)`, b.right],
    ["Woanders", b.other],
  ];
  return (
    <Section title={`Beim Scoren (Ziel ${b.target})`}>
      <div className="flex flex-col gap-2 rounded-[10px] bg-card p-4">
        {rows.map(([label, n]) => {
          const p = n / b.darts;
          return (
            <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_44px] items-center gap-3 text-[14px]">
              <span className="truncate font-semibold">{label}</span>
              <span className="h-3 overflow-hidden rounded-r bg-fill">
                <span className="block h-full rounded-r bg-link" style={{ width: `${Math.max(p * 100, n ? 2 : 0)}%` }} />
              </span>
              <span className="num text-right text-mut">{Math.round(p * 100)} %</span>
            </div>
          );
        })}
        <p className="pt-1 text-[12px] text-mut">Aus {b.darts} Darts, die du bei 100 Rest oder mehr geworfen hast.</p>
      </div>
    </Section>
  );
}

function Doubles({ a }: { a: Analysis }) {
  return (
    <Section title="Deine Doppel">
      <div className="overflow-hidden rounded-[10px] bg-card">
        <div className="num grid grid-cols-[1fr_auto_auto] gap-4 px-4 pb-1 pt-2.5 text-[12px] font-semibold text-mut">
          <span>Doppel</span>
          <span className="text-right">Versuche</span>
          <span className="w-12 text-right">Quote</span>
        </div>
        {a.doubles.slice(0, 8).map((d) => (
          <div key={d.target} className="num grid grid-cols-[1fr_auto_auto] gap-4 border-t border-line px-4 py-2 text-[15px]">
            <span className="font-bold">{d.target === 25 ? "Bull" : `D${d.target}`}</span>
            <span className="text-right text-mut">
              {d.hits} / {d.attempts}
            </span>
            <span className="w-12 text-right font-bold">{Math.round((d.hits / d.attempts) * 100)} %</span>
          </div>
        ))}
      </div>
    </Section>
  );
}
