"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { makeScore, type Multiplier } from "@/vision/board";
import { addDart, addTotal, correctDart, describeSettings, playMatch, undo, type Dart, type MatchState, type Turn } from "@/game/x01";
import { suggestCheckout } from "@/game/checkout";
import { average, checkoutRate, fmtAvg, fmtPct, matchStats } from "@/game/stats";
import { withResult } from "@/logic/evening";
import { keepAwake } from "@/lib/camera";
import type { Game, Player } from "@/data/types";
import { Badge, Button } from "./bits";

type Props = {
  game: Game;
  players: Map<string, Player>;
  /** e.g. "Scheibe 1 · Viertelfinale" */
  title: string;
  onSave: (g: Game) => void;
  onBack: () => void;
  /** Shown on the result screen, e.g. "Nächstes Match". */
  next?: { label: string; onClick: () => void } | null;
};

type Edit = { turn: number; dart: number } | null;
type Flash = { key: number; text: string; kind: "180" | "leg" | "bust" } | null;

export default function Scoring({ game, players, title, onSave, onBack, next }: Props) {
  const [mult, setMult] = useState<Multiplier>(1);
  const [mode, setMode] = useState<"darts" | "total">("darts");
  const [total, setTotal] = useState("");
  const [edit, setEdit] = useState<Edit>(null);
  const [history, setHistory] = useState(false);
  const [flash, setFlash] = useState<Flash>(null);
  const flashKey = useRef(0);

  const state = useMemo(() => playMatch(game.settings, game.players.length, game.turns, game.starter), [game]);
  const stats = useMemo(() => matchStats(state), [state]);
  const leg = state.legs[state.legs.length - 1];
  const started = game.turns.length > 0;

  useEffect(() => {
    let lock: { release: () => void } | null = null;
    void keepAwake().then((l) => (lock = l));
    return () => lock?.release();
  }, []);

  const save = (turns: Turn[], starter = game.starter) => {
    const before = state;
    const g = withResult({ ...game, turns, starter });
    const after = playMatch(g.settings, g.players.length, g.turns, g.starter);
    announce(before, after);
    onSave(g);
  };

  const announce = (before: MatchState, after: MatchState) => {
    const lastLeg = after.legs[after.legs.length - 1];
    const prevTurns = before.legs.reduce((s, l) => s + l.turns.length, 0);
    const nowTurns = after.legs.reduce((s, l) => s + l.turns.length, 0);
    if (nowTurns < prevTurns) return;
    const allTurns = after.legs.flatMap((l) => l.turns);
    const t = allTurns[allTurns.length - 1];
    if (!t || t.open) return;
    flashKey.current++;
    if (t.checkout && after.winner === null) {
      setFlash({ key: flashKey.current, text: `Leg an ${name(t.player)}`, kind: "leg" });
    } else if (t.scored === 180) {
      setFlash({ key: flashKey.current, text: "180", kind: "180" });
    } else if (t.bust) {
      setFlash({ key: flashKey.current, text: "Überworfen", kind: "bust" });
    }
    void lastLeg;
  };

  const name = (i: number) => players.get(game.players[i])?.name ?? `Spieler ${i + 1}`;

  const throwDart = (segment: number, m: Multiplier) => {
    const d: Dart = segment === 0 ? makeScore(0, 0) : makeScore(segment, segment === 25 && m === 3 ? 2 : m);
    setMult(1);
    if (edit) {
      save(correctDart(game.turns, edit.turn, edit.dart, d));
      setEdit(null);
      return;
    }
    save(addDart(state, game.turns, d));
  };

  const submitTotal = () => {
    const n = Number(total);
    if (!Number.isFinite(n) || n < 0 || n > 180) return;
    setTotal("");
    save(addTotal(state, game.turns, n, 3));
  };

  const current = state.current;
  const remaining = current !== null ? state.remaining[current] : 0;
  const dartsLeft = 3 - state.currentDarts.length;
  const checkout = current !== null && state.opened[current] ? suggestCheckout(remaining, dartsLeft, game.settings.out) : null;
  const currentTurnIndex = game.turns.length - (state.currentDarts.length > 0 ? 1 : 0);
  const lastClosed = leg.turns.filter((t) => !t.open).slice(-1)[0];

  const finished = state.winner !== null;
  const two = game.players.length === 2;

  return (
    <div className="scoring safe-x relative flex min-h-[100dvh] flex-col gap-3 pb-[max(env(safe-area-inset-bottom),12px)] pt-[max(env(safe-area-inset-top),10px)]">
      <div className="flex items-center justify-between gap-2">
        <button onClick={onBack} className="min-h-[44px] shrink-0 whitespace-nowrap pr-3 text-[17px] text-acc">
          ‹ Zurück
        </button>
        <h1 className="min-w-0 truncate text-[15px] font-semibold">{title}</h1>
        <button onClick={() => setHistory(true)} className="min-h-[44px] shrink-0 pl-3 text-[15px] text-acc">
          Verlauf
        </button>
      </div>

      <div className="scoring-grid grid gap-3">
        <div className="flex flex-col gap-3">
          {/* Scoreboard */}
          <div className={`rounded-[22px] bg-card p-3 ${two ? "grid grid-cols-[1fr_auto_1fr] items-end" : "flex flex-col gap-1"}`}>
            {game.players.map((pid, i) => {
              const active = i === current;
              const p = players.get(pid);
              const st = stats[i];
              if (two) {
                const block = (
                  <div key={pid} className={`flex flex-col items-center gap-0.5 ${active ? "" : "opacity-55"}`}>
                    <Badge player={p} size={32} />
                    <span className="max-w-full truncate text-[17px] font-semibold">{p?.name ?? "?"}</span>
                    <span key={state.remaining[i]} className="num pop text-[clamp(44px,15vw,64px)] font-bold leading-none tracking-tight">
                      {state.remaining[i]}
                    </span>
                    <span className="num text-[12px] text-mut">Ø {fmtAvg(average(st))}</span>
                    <span className={`mt-1 h-1 w-14 rounded-full ${active ? "bg-hi" : "bg-transparent"}`} />
                  </div>
                );
                if (i === 0)
                  return [
                    block,
                    <div key="mid" className="flex flex-col items-center px-1 pb-6">
                      <span className="text-[12px] text-mut">{game.settings.setsToWin > 0 ? "Sets" : "Legs"}</span>
                      <span className="num text-[24px] font-bold">
                        {(game.settings.setsToWin > 0 ? state.sets : state.legsTotal).join("–")}
                      </span>
                      {game.settings.setsToWin > 0 && <span className="num text-[12px] text-mut">Legs {state.legsInSet.join("–")}</span>}
                    </div>,
                  ];
                return block;
              }
              return (
                <div key={pid} className={`flex items-center gap-3 rounded-xl px-2 py-1.5 ${active ? "bg-fill" : ""}`}>
                  <Badge player={p} size={30} />
                  <span className="flex-1 truncate text-[17px] font-semibold">{p?.name}</span>
                  <span className="num text-[13px] text-mut">{state.legsTotal[i]} L · Ø {fmtAvg(average(st))}</span>
                  <span key={state.remaining[i]} className="num pop w-[72px] text-right text-[34px] font-bold">
                    {state.remaining[i]}
                  </span>
                </div>
              );
            })}
          </div>

          {!started && game.players.length > 1 && (
            <div className="rounded-2xl bg-card p-3">
              <div className="pb-2 text-[13px] text-mut">Wer beginnt? (z. B. nach Ausbullen)</div>
              <div className="flex flex-wrap gap-2">
                {game.players.map((pid, i) => (
                  <button key={pid} onClick={() => onSave({ ...game, starter: i })} className={`min-h-[40px] rounded-full px-4 text-[15px] font-semibold ${game.starter === i ? "bg-acc text-acc-ink" : "bg-fill"}`}>
                    {players.get(pid)?.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!finished && (
            <>
              <div className="flex min-h-[24px] items-center justify-between px-1 text-[15px]">
                <span className="text-mut">
                  {current !== null && !state.opened[current] ? "Double zum Start nötig" : checkout ? "Checkout" : lastClosed ? `Letzte Aufnahme: ${lastClosed.bust ? "überworfen" : lastClosed.scored}` : describeSettings(game.settings)}
                </span>
                {checkout && <span key={checkout.map((d) => d.label).join()} className="num slide font-bold text-hi">{checkout.map((d) => d.label).join(" · ")}</span>}
              </div>
              <div className="grid grid-cols-[repeat(3,minmax(0,1fr))_64px] items-center gap-2">
                {[0, 1, 2].map((k) => {
                  const d = state.currentDarts[k];
                  const isEdit = edit && edit.turn === currentTurnIndex && edit.dart === k;
                  if (!d)
                    return (
                      <div key={k} className={`flex min-h-[52px] items-center justify-center rounded-xl border-[1.5px] border-dashed text-[14px] text-mut ${k === state.currentDarts.length ? "border-hi" : "border-line"}`}>
                        Dart {k + 1}
                      </div>
                    );
                  return (
                    <button key={k} onClick={() => setEdit(isEdit ? null : { turn: currentTurnIndex, dart: k })} className={`num up min-h-[52px] rounded-xl text-[21px] font-bold ${isEdit ? "bg-hi text-white" : "bg-card"}`} aria-label={`Dart ${k + 1}: ${d.label}, antippen zum Korrigieren`}>
                      {d.label}
                    </button>
                  );
                })}
                <span className="num text-center text-[24px] font-bold">{state.currentDarts.reduce((s, d) => s + d.points, 0)}</span>
              </div>
              {edit && <div className="px-1 text-[13px] font-semibold text-hi">Korrektur: tippe den richtigen Wert ein.</div>}
            </>
          )}
        </div>

        {!finished ? (
          <div className="mt-auto flex flex-col gap-1.5">
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-fill p-1 text-[14px] font-semibold">
              <button onClick={() => setMode("darts")} className={`min-h-[34px] rounded-[9px] ${mode === "darts" ? "bg-card" : "text-mut"}`}>
                Einzelne Darts
              </button>
              <button onClick={() => setMode("total")} className={`min-h-[34px] rounded-[9px] ${mode === "total" ? "bg-card" : "text-mut"}`}>
                Summe
              </button>
            </div>
            {mode === "darts" ? <Keypad mult={mult} setMult={setMult} onDart={throwDart} onUndo={() => (setEdit(null), save(undo(game.turns)))} /> : <TotalPad value={total} setValue={setTotal} onSubmit={submitTotal} onUndo={() => save(undo(game.turns))} />}
          </div>
        ) : (
          <Result state={state} stats={stats} game={game} name={name} next={next} onBack={onBack} onUndo={() => save(undo(game.turns))} />
        )}
      </div>

      {flash && (
        <div key={flash.key} className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center" onAnimationEnd={() => setFlash(null)}>
          <div className={`burst rounded-3xl px-8 py-5 text-center font-black shadow-2xl ${flash.kind === "180" ? "bg-hi text-[72px] text-white" : flash.kind === "bust" ? "bg-live text-[32px] text-white" : "bg-acc text-[32px] text-acc-ink"}`}>
            {flash.text}
          </div>
        </div>
      )}

      {history && <History game={game} state={state} name={name} onClose={() => setHistory(false)} onPick={(turn, dart) => (setEdit({ turn, dart }), setHistory(false), setMode("darts"))} />}
    </div>
  );
}

function Keypad({ mult, setMult, onDart, onUndo }: { mult: Multiplier; setMult: (m: Multiplier) => void; onDart: (seg: number, m: Multiplier) => void; onUndo: () => void }) {
  const key = "kp num rounded-[10px] bg-key text-[19px] font-semibold shadow-[0_1px_0_rgba(0,0,0,0.12)] active:scale-95 transition";
  return (
    <>
      <div className="grid grid-cols-3 gap-1.5">
        <button onClick={() => setMult(mult === 2 ? 1 : 2)} aria-pressed={mult === 2} className={`${key} ${mult === 2 ? "!bg-ink text-app" : ""}`}>
          Double
        </button>
        <button onClick={() => setMult(mult === 3 ? 1 : 3)} aria-pressed={mult === 3} className={`${key} ${mult === 3 ? "!bg-hi text-white" : ""}`}>
          Triple
        </button>
        <button onClick={onUndo} className={key}>
          Zurück
        </button>
      </div>
      <div className="grid grid-cols-5 gap-1.5">
        {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
          <button key={n} onClick={() => onDart(n, mult)} className={key}>
            {n}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <button onClick={() => onDart(0, 0)} className={`${key} !bg-fill`}>
          Daneben
        </button>
        <button onClick={() => onDart(25, mult === 2 ? 2 : 1)} className={key}>
          25
        </button>
        <button onClick={() => onDart(25, 2)} className={key}>
          Bull
        </button>
      </div>
    </>
  );
}

function TotalPad({ value, setValue, onSubmit, onUndo }: { value: string; setValue: (v: string) => void; onSubmit: () => void; onUndo: () => void }) {
  const key = "kp kp-l num rounded-[10px] bg-key text-[22px] font-semibold shadow-[0_1px_0_rgba(0,0,0,0.12)] active:scale-95 transition";
  const press = (d: string) => setValue((value + d).replace(/^0+(?=\d)/, "").slice(0, 3));
  return (
    <>
      <div className="num flex min-h-[52px] items-center justify-center rounded-xl bg-card text-[32px] font-bold">{value || <span className="text-mut">0</span>}</div>
      <div className="grid grid-cols-3 gap-1.5">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} onClick={() => press(d)} className={key}>
            {d}
          </button>
        ))}
        <button onClick={() => (value ? setValue(value.slice(0, -1)) : onUndo())} className={`${key} !text-[16px]`}>
          {value ? "Löschen" : "Zurück"}
        </button>
        <button onClick={() => press("0")} className={key}>
          0
        </button>
        <button onClick={onSubmit} className={`${key} !bg-acc !text-acc-ink !text-[17px]`}>
          OK
        </button>
      </div>
    </>
  );
}

function Result({ state, stats, game, name, next, onBack, onUndo }: { state: MatchState; stats: ReturnType<typeof matchStats>; game: Game; name: (i: number) => string; next?: Props["next"]; onBack: () => void; onUndo: () => void }) {
  const w = state.winner!;
  const score = game.settings.setsToWin > 0 ? state.sets : state.legsTotal;
  return (
    <div className="up mt-2 flex flex-col gap-3">
      <div className="rounded-[22px] bg-card p-5 text-center">
        <div className="text-[15px] text-mut">Gewonnen</div>
        <div className="text-[30px] font-bold">{name(w)}</div>
        <div className="num text-[44px] font-black">{score.join(" : ")}</div>
      </div>
      <div className="overflow-hidden rounded-2xl bg-card">
        <table className="num w-full text-[15px]">
          <thead>
            <tr className="text-[12px] text-mut">
              <th className="px-3 py-2 text-left font-semibold" />
              {game.players.map((_, i) => (
                <th key={i} className="px-3 py-2 text-right font-semibold">
                  {name(i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              ["Average", (i: number) => fmtAvg(average(stats[i]))],
              ["180er", (i: number) => String(stats[i].t180)],
              ["Höchstes Finish", (i: number) => String(stats[i].highestFinish || "–")],
              ["Checkout-Quote", (i: number) => (stats[i].checkoutAttempts ? fmtPct(checkoutRate(stats[i])) : "–")],
              ["Bestes Leg (Darts)", (i: number) => String(stats[i].bestLeg || "–")],
            ].map(([label, f]) => (
              <tr key={label as string} className="border-t border-line">
                <td className="px-3 py-2 text-mut">{label as string}</td>
                {game.players.map((_, i) => (
                  <td key={i} className="px-3 py-2 text-right font-semibold">
                    {(f as (i: number) => string)(i)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {next && <Button onClick={next.onClick}>{next.label}</Button>}
      <Button kind="plain" onClick={onBack}>
        Fertig
      </Button>
      <button onClick={onUndo} className="min-h-[44px] text-[15px] text-mut">
        Letzten Dart zurücknehmen
      </button>
    </div>
  );
}

function History({ game, state, name, onClose, onPick }: { game: Game; state: MatchState; name: (i: number) => string; onClose: () => void; onPick: (turn: number, dart: number) => void }) {
  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-app" role="dialog" aria-label="Verlauf">
      <div className="safe-top safe-x flex items-center justify-between pb-2">
        <h2 className="text-[22px] font-bold">Verlauf</h2>
        <button onClick={onClose} className="min-h-[44px] text-[17px] font-semibold text-acc">
          Fertig
        </button>
      </div>
      <div className="safe-x flex-1 overflow-y-auto pb-10">
        <p className="pb-2 text-[13px] text-mut">Tippe auf einen Dart, um ihn zu korrigieren. Alles danach wird neu berechnet.</p>
        {[...state.legs].reverse().map((leg, li) => (
          <div key={li} className="mb-4">
            <div className="pb-1 text-[13px] font-semibold uppercase text-mut">
              {game.settings.setsToWin > 0 ? `Set ${leg.set + 1} · ` : ""}Leg {leg.leg + 1}
              {leg.winner !== null ? ` · ${name(leg.winner)}` : ""}
            </div>
            <div className="overflow-hidden rounded-2xl bg-card">
              {[...leg.turns].reverse().map((t) => (
                <div key={t.index} className="flex items-center gap-2 border-t border-line px-3 py-2 first:border-t-0">
                  <span className="w-20 truncate text-[14px] text-mut">{name(t.player)}</span>
                  <div className="flex flex-1 gap-1.5">
                    {t.turn.kind === "darts" ? (
                      t.turn.darts.map((d, di) => (
                        <button key={di} onClick={() => onPick(t.index, di)} className="num min-h-[36px] min-w-[52px] rounded-lg bg-fill px-2 text-[15px] font-semibold">
                          {d.label}
                        </button>
                      ))
                    ) : (
                      <span className="num text-[15px] text-mut">Summe {t.turn.total}</span>
                    )}
                  </div>
                  <span className={`num w-12 text-right text-[16px] font-bold ${t.bust ? "text-live" : ""}`}>{t.bust ? "B" : t.scored}</span>
                  <span className="num w-10 text-right text-[13px] text-mut">{t.remainingAfter}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
