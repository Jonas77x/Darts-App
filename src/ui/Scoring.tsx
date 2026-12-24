"use client";

import { haptic } from "@/lib/haptics";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { makeScore, type Multiplier } from "@/vision/board";
import { addDart, bestOfLegs, correctDart, dartAt, describeSettings, playMatch, turnEnd, undo, type Dart, type MatchState, type Turn } from "@/game/x01";
import { nextDarts, suggestCheckout } from "@/game/checkout";
import { average, checkoutRate, fmtAvg, fmtPct, matchStats } from "@/game/stats";
import { matchReport } from "@/game/report";
import { botDart, spreadForAverage } from "@/game/bot";
import { botLevel, isBot } from "@/logic/bots";
import { useRanks } from "@/logic/useRanks";
import { withResult } from "@/logic/evening";
import { keepAwake } from "@/lib/camera";
import type { Game, Player } from "@/data/types";
import { Button } from "./bits";
import { BadgeChips } from "./Medal";
import { matchBadges } from "@/game/badges";
import { callPhrase, requirePhrase, type Phrase } from "@/game/caller";
import { WatchPanel } from "./WatchPanel";
import { GameMenu } from "./GameMenu";
import { TvHeader, TvRow } from "./TvBoard";
import { callerLang, say } from "@/lib/caller";
import { useCameraCounts, useCheckoutPref } from "@/lib/viewPrefs";
import { CameraScreen } from "./camera/CameraScreen";
import { TakeBack } from "./camera/TakeBack";
import { forgetTurns, reportTyped, useCameraVisits } from "./camera/useCameraVisits";
import { NextVisit } from "./camera/NextVisit";
import { usePause } from "./usePause";

type Props = {
  game: Game;
  players: Map<string, Player>;
  /** e.g. "Scheibe 1 · Viertelfinale" */
  title: string;
  onSave: (g: Game) => void;
  onBack: () => void;
  /** Shown on the result screen, e.g. "Nächstes Match". */
  next?: { label: string; onClick: () => void } | null;
  /** Another phone counts this game: show it read-only, with this to take over. */
  watch?: (() => void) | null;
  /** The result can no longer be changed: a match that depends on it is already being played. */
  locked?: boolean;
};

type Edit = { turn: number; dart: number } | null;
type Flash = { key: number; text: string; sub?: string; kind: "180" | "leg" | "set" | "bust" } | null;

export default function Scoring({ game, players, title, onSave, onBack, next, watch, locked }: Props) {
  const [mult, setMult] = useState<Multiplier>(1);
  const [edit, setEdit] = useState<Edit>(null);
  // Who only watches cannot correct anything, also not once the match is over.
  if (watch && edit) setEdit(null);
  const [history, setHistory] = useState(false);
  const [flash, setFlash] = useState<Flash>(null);
  const flashKey = useRef(0);

  const state = useMemo(() => playMatch(game.settings, game.players.length, game.turns, game.starter), [game]);
  const stats = useMemo(() => matchStats(state), [state]);
  const ranks = useRanks();
  const leg = state.legs[state.legs.length - 1];
  const started = game.turns.length > 0;

  /** The turn that was finished last stays on the screen for a moment, and while one of its darts is being corrected. */
  const closed = state.legs.flatMap((l) => l.turns).findLast((t) => !t.open) ?? null;
  const paused = usePause(game.id, closed && { index: closed.index, darts: closed.turn.kind === "darts" ? closed.turn.darts : [] }, state.currentDarts.length > 0);
  const kept = closed && (paused || edit?.turn === closed.index) ? closed : null;
  /** What is shown; `state` is what counts. */
  const shown = kept ? turnEnd(state, kept) : state;

  useEffect(() => {
    let lock: { release: () => void } | null = null;
    void keepAwake().then((l) => (lock = l));
    return () => lock?.release();
  }, []);

  /** Turns the caller has already announced (a camera visit may change after that). */
  const called = useRef(game.turns.length - (state.currentDarts.length > 0 ? 1 : 0));

  const save = (turns: Turn[], quiet = false) => {
    const before = state;
    const g = withResult({ ...game, turns });
    const after = playMatch(g.settings, g.players.length, g.turns, g.starter);
    if (!quiet) announce(before, after);
    onSave(g);
  };

  const announce = (before: MatchState, after: MatchState) => {
    const prevTurns = before.legs.reduce((s, l) => s + l.turns.length, 0);
    const nowTurns = after.legs.reduce((s, l) => s + l.turns.length, 0);
    if (nowTurns < prevTurns) return;
    const allTurns = after.legs.flatMap((l) => l.turns);
    const t = allTurns[allTurns.length - 1];
    if (!t || t.open) return;
    called.current = nowTurns;
    flashKey.current++;
    const setWon = after.sets.some((n, i) => n > (before.sets[i] ?? 0));
    callTurn(after, t, setWon);
    if (t.checkout && after.winner === null) {
      setFlash({ key: flashKey.current, text: setWon ? "SET WIN" : "LEG WIN", sub: name(t.player), kind: setWon ? "set" : "leg" });
    } else if (t.scored === 180) {
      setFlash({ key: flashKey.current, text: "180", sub: name(t.player), kind: "180" });
    } else if (t.bust) {
      setFlash({ key: flashKey.current, text: "BUST", sub: `${name(t.player)} hat sich überworfen`, kind: "bust" });
    }
  };

  /** The camera saw something: announce a turn once it is over and every point was seen. */
  const cameraTurns = (turns: Turn[], hidden: boolean) => {
    const g = withResult({ ...game, turns });
    const after = playMatch(g.settings, g.players.length, g.turns, g.starter);
    const t = after.legs.flatMap((l) => l.turns).at(-1);
    const won = !!t?.checkout && !state.legs.some((l) => l.turns.some((x) => x.index === t.index && x.checkout));
    if (t && !t.open && !hidden && (t.index >= called.current || won)) announce(playMatch(g.settings, g.players.length, turns.slice(0, -1), g.starter), after);
    called.current = Math.min(called.current, turns.length);
    if (turns !== game.turns) onSave(g);
  };
  const camera = useCameraCounts() && !watch && !locked;
  const count = useCameraVisits(game, camera, cameraTurns);

  const name = (i: number) => players.get(game.players[i])?.name ?? `Spieler ${i + 1}`;

  /** The caller: score of the turn (or game shot), then what the next player requires. */
  const callTurn = (after: MatchState, t: MatchState["legs"][number]["turns"][number], setWon: boolean) => {
    const lang = callerLang();
    const phrases: Phrase[] = [];
    if (t.checkout) {
      const leg = after.legs.find((l) => l.turns.includes(t));
      phrases.push(callPhrase({ kind: "leg", name: name(t.player), leg: leg?.leg ?? 0, set: setWon && after.winner === null, match: after.winner !== null }, lang));
    } else phrases.push(callPhrase(t.bust ? { kind: "bust" } : { kind: "score", points: t.scored }, lang));
    const next = after.current;
    if (after.winner === null && next !== null && after.opened[next]) {
      const rem = after.remaining[next];
      if (suggestCheckout(rem, 3, game.settings.out)) phrases.push(requirePhrase(name(next), rem, lang));
    }
    say(phrases);
  };

  const throwDart = (segment: number, m: Multiplier) => {
    const d: Dart = segment === 0 ? makeScore(0, 0) : makeScore(segment, segment === 25 && m === 3 ? 2 : m);
    setMult(1);
    if (edit) {
      // An older turn: the last one was already called, don't call it again.
      reportTyped(game.id, edit.turn, edit.dart, d);
      save(correctDart(game.turns, edit.turn, edit.dart, d), edit.turn !== game.turns.length - 1);
      setEdit(null);
      return;
    }
    // While the last turn is still shown, the keys are there already, but these darts are not for them.
    if (state.winner !== null || botNext) return;
    save(addDart(state, game.turns, d));
  };

  /** While correcting, "Zurück" only leaves the correction. */
  const back = () => {
    if (edit) setEdit(null);
    else undoMine();
  };

  /** Undo the last dart of a person; darts a bot threw after it go too (it throws them again). */
  const undoMine = () => {
    let turns = game.turns;
    while (turns.length > 0) {
      const all = playMatch(game.settings, game.players.length, turns, game.starter).legs.flatMap((l) => l.turns);
      const last = all[all.length - 1];
      turns = undo(turns);
      if (!last || !isBot(game.players[last.player])) break;
    }
    setEdit(null);
    save(turns);
  };

  /** The camera's "Zurück": the last turn of a person, which can be put right or struck off (with what a bot threw after it). */
  const lastTurn = state.legs.flatMap((l) => l.turns).findLast((t) => !isBot(game.players[t.player]));
  /**
   * The match is over, but the last dart was read wrong: with the camera its
   * right value is typed in. Taken back, the camera would write it down again.
   */
  const lastDarts = camera && lastTurn?.index === game.turns.length - 1 && lastTurn.turn.kind === "darts" ? lastTurn.turn.darts.length : 0;
  const fixLast = lastDarts > 0 ? () => setEdit({ turn: game.turns.length - 1, dart: lastDarts - 1 }) : null;
  const dropTurn = (turn: number) => {
    forgetTurns(game.id, turn);
    called.current = Math.min(called.current, turn);
    save(game.turns.slice(0, turn), true);
  };

  const hasBot = game.players.some(isBot);
  const botNext = state.winner === null && state.current !== null && isBot(game.players[state.current]) && !edit && !watch && !count.visit ? game.players[state.current] : null;
  const botThrow = useEffectEvent((id: string) => save(addDart(state, game.turns, botDart(state, spreadForAverage(botLevel(id))))));
  const botToThrow = paused ? null : botNext;
  const firstOfTurn = state.currentDarts.length === 0;
  useEffect(() => {
    if (!botToThrow) return;
    const timer = setTimeout(() => botThrow(botToThrow), firstOfTurn ? 900 : 800);
    return () => clearTimeout(timer);
  }, [botToThrow, game.turns, firstOfTurn]);

  const current = state.current;
  const remaining = current !== null ? state.remaining[current] : 0;
  const dartsLeft = 3 - state.currentDarts.length;
  const checkoutPref = useCheckoutPref();
  const checkout = checkoutPref !== "off" && !kept && current !== null && state.opened[current] ? nextDarts(remaining, dartsLeft, game.settings.out, state.currentDarts, checkoutPref) : null;
  const shownTurn = kept?.index ?? game.turns.length - (state.currentDarts.length > 0 ? 1 : 0);
  const lastClosed = leg.turns.filter((t) => !t.open).slice(-1)[0];

  const wayOut = checkout?.map((d) => d.label) ?? null;

  // A dart of a finished match is being corrected: the keypad comes back for it.
  const finished = state.winner !== null && !edit && !kept;

  const withSets = game.settings.setsToWin > 0;
  // Same words as in the settings ("Best of 5").
  const length = withSets ? `Best of ${game.settings.setsToWin * 2 - 1} Sets` : bestOfLegs(game.settings.legsToWin);
  const titleNames = game.players.length <= 2 ? game.players.map((_, i) => name(i)) : null;
  const scoreCols = withSets ? "var(--tv-sets) var(--tv-sets) var(--tv-rest)" : "var(--tv-legs) var(--tv-rest)";
  const askStarter = !started && game.players.length > 1 && !hasBot && !watch;
  // In landscape one box of fixed height shows one thing at a time, so the board never jumps.
  const slotTaken = askStarter || edit ? "sc-off" : "";
  const rowStats = (st: (typeof stats)[number]) => `Ø ${fmtAvg(average(st))}${st.t180 ? ` · ${st.t180} × 180` : ""}`;

  /** The camera counts; for a correction in an older turn the keypad comes back. */
  const live = camera && !finished && !edit;
  const cameraScreen = () => {
    // the player stays on the screen until the darts are pulled, also when the turn is over
    const seen = count.turn === null ? null : (state.legs.flatMap((l) => l.turns).find((t) => t.index === count.turn) ?? null);
    const turn = seen ?? kept;
    const at = turn?.player ?? current ?? 0;
    const closed = !!turn && !turn.open;
    const view = closed ? turnEnd(state, turn) : state;
    const start = turn ? turn.remainingAfter + (turn.bust ? 0 : turn.scored) : remaining;
    return (
      <CameraScreen
        count={count}
        at={at}
        seats={game.players.map((pid, i) => ({
          id: pid,
          player: players.get(pid),
          rank: ranks.get(pid),
          value: String(view.remaining[i]),
          won: withSets ? [state.sets[i], state.legsInSet[i]] : [state.legsTotal[i]],
        }))}
        before={turn && !turn.bust && turn.scored > 0 ? String(start) : null}
        label="Rest"
        figure={{ label: "Ø", value: fmtAvg(average(stats[at])) }}
        plan={closed || count.held ? null : wayOut}
        note={current !== null && !state.opened[current] && !turn ? "Double zum Start nötig" : null}
        onStarter={askStarter ? (i) => onSave({ ...game, starter: i }) : null}
        typed={seen ? count.typed : view.currentDarts}
        sum
        nextName={closed && current !== null && game.players.length > 1 ? name(current) : null}
        over={turn?.checkout ? "won" : turn?.bust ? "bust" : null}
        bot={botToThrow ? name(game.players.indexOf(botToThrow)) : null}
      />
    );
  };

  return (
    <div className="scoring safe-x relative mx-auto flex h-[100dvh] w-full max-w-[1400px] flex-col gap-2.5 overflow-hidden pb-[max(env(safe-area-inset-bottom),12px)] pt-[max(calc(env(safe-area-inset-top)+8px),16px)]">
      <div className="sc-top flex items-center justify-between gap-2">
        <GameMenu running={game.turns.length > 0 && state.winner === null && !watch} resumable={!!game.tournamentId} x01 camera={watch ? null : camera} onHistory={live ? () => setHistory(true) : undefined} onLeave={onBack} />
        <span className="hidden min-w-0 truncate text-[14px] font-bold uppercase tracking-wide text-mut side:block">{title}</span>
        {live ? (
          <span className="flex shrink-0 gap-2">
            <TakeBack last={lastTurn ? { index: lastTurn.index, name: name(lastTurn.player), darts: lastTurn.turn.kind === "darts" ? lastTurn.turn.darts : null } : null} onFix={(turn, dart) => setEdit({ turn, dart })} onDrop={dropTurn} />
            <NextVisit count={count} />
          </span>
        ) : (
          <button onClick={() => setHistory(true)} className="min-h-[40px] shrink-0 pl-3 text-[16px] font-semibold text-link">
            Verlauf
          </button>
        )}
      </div>

      {live ? (
        cameraScreen()
      ) : (
      <div className={`scoring-grid grid gap-2.5 ${finished ? "is-done" : ""}`}>
        <div className="flex flex-col gap-2.5">
          {/* Title plate */}
          <div className="title-plate plate grit flex items-stretch">
            <span className="w-2 shrink-0 bg-cy" />
            <span className="streak w-[120px]" style={{ top: -2, left: 40, background: "linear-gradient(90deg,#d63cf0,#7b4dff)" }} />
            <span className="streak w-[90px]" style={{ bottom: 4, right: -10, background: "linear-gradient(90deg,#7b4dff,#2f7bff)", animationDelay: ".15s" }} />
            <div className="relative min-w-0 flex-1 px-3 py-2 text-center">
              <h1 className="chalk truncate text-[26px] font-extrabold leading-tight tracking-[.02em]">
                {titleNames ? (
                  <>
                    {titleNames[0]}
                    {titleNames[1] && (
                      <>
                        {" "}
                        <span className="text-cy">v</span> {titleNames[1]}
                      </>
                    )}
                  </>
                ) : (
                  "Freies Spiel"
                )}
              </h1>
              <div className="truncate text-[13px] font-medium text-cy">{title}</div>
            </div>
          </div>

          {/* Scoreboard like on TV: white name panels with rank and flag, dark score cells */}
          <div className="tv-board plate grit num">
            <TvHeader label={`${length} · ${game.settings.start}`} cols={scoreCols}>
              {withSets && <span className="text-center">Sets</span>}
              <span className="text-center">Legs</span>
              <span />
            </TvHeader>
            {game.players.map((pid, i) => (
              <TvRow key={pid} player={players.get(pid)} rank={ranks.get(pid)} active={i === shown.current} first={i === 0} cols={scoreCols} sub={rowStats(stats[i])}>
                {withSets && <span className="tv-small text-center text-[20px] font-medium">{state.sets[i]}</span>}
                <span className="tv-small text-center text-[20px] font-medium">{withSets ? state.legsInSet[i] : state.legsTotal[i]}</span>
                <span key={shown.remaining[i]} className="tv-big pop pr-3.5 text-right text-[31px] font-bold tracking-tight text-cy">
                  {shown.remaining[i]}
                </span>
              </TvRow>
            ))}
            <div className="tv-foot flex justify-between gap-3 border-t border-plate-line bg-white/5 px-3.5 py-1.5 text-[12px] font-semibold text-plate-mut">
              <span className="truncate">{describeSettings(game.settings)}</span>
              <span className="shrink-0">{stats.map((st) => `Ø ${fmtAvg(average(st))}`).join(" · ")}</span>
            </div>
          </div>

          {!finished && (
            <div className="sc-slot contents">
              {askStarter && (
                <div className="sc-starter flex flex-wrap items-center gap-2 rounded-[10px] bg-card px-3 py-2">
                  <div className="shrink-0 text-[13px] font-semibold text-mut side:text-[16px]">Wer beginnt?</div>
                  <div className="flex min-w-0 flex-1 justify-end gap-2 self-stretch side:self-auto">
                    {game.players.map((pid, i) => (
                      <button key={pid} onClick={() => onSave({ ...game, starter: i })} className={`min-w-0 truncate rounded-md px-3 text-[15px] font-bold side:min-h-[32px] side:min-w-[110px] ${game.starter === i ? "bg-acc text-acc-ink" : "bg-fill"}`}>
                        {players.get(pid)?.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {edit ? (
                <div className="sc-note order-1 px-1 text-[13px] font-bold text-hi">Statt {dartAt(game.turns, edit.turn, edit.dart)?.label}: Tippe den richtigen Wert ein. „Zurück“ bricht ab.</div>
              ) : null}
              {shown.current !== null && !shown.opened[shown.current] ? (
                <div className={`sc-note px-1 text-[13px] font-bold uppercase tracking-wide text-mut ${slotTaken}`}>Double zum Start nötig</div>
              ) : (
                <div className={`sc-note px-1 text-[13px] font-semibold text-mut ${slotTaken}`}>
                  {lastClosed ? (
                    <>
                      <span>Letzte Aufnahme</span>
                      {lastClosed.bust ? <span className="sc-value num">überworfen</span> : <span className="sc-value num">{lastClosed.scored}</span>}
                    </>
                  ) : (
                    describeSettings(game.settings)
                  )}
                </div>
              )}
            </div>
          )}

          {!finished && (
            <>
              <div className="sc-darts has-sum grid grid-cols-[repeat(3,minmax(0,1fr))_64px] items-center gap-1.5">
                {[0, 1, 2].map((k) => {
                  const d = shown.currentDarts[k];
                  const way = wayOut?.[k - shown.currentDarts.length];
                  const isEdit = edit && edit.turn === shownTurn && edit.dart === k;
                  if (!d)
                    return (
                      <div key={k} className={`flex min-h-[52px] items-center justify-center rounded-lg border-[1.5px] ${way ? `num is-plan text-[21px] font-extrabold ${!kept && k === shown.currentDarts.length ? "is-next" : ""}` : `border-dashed text-[13px] font-semibold text-mut ${!kept && k === shown.currentDarts.length ? "border-hi" : "border-mut/50"}`}`} aria-label={way ? `Dart ${k + 1}, Vorschlag ${way}` : undefined}>
                        {way ?? `Dart ${k + 1}`}
                      </div>
                    );
                  return (
                    <button key={k} disabled={!!watch} onClick={() => setEdit(isEdit ? null : { turn: shownTurn, dart: k })} className={`num up min-h-[52px] rounded-lg text-[21px] font-extrabold shadow-[0_1px_0_rgba(0,0,0,0.12)] ${isEdit ? "bg-hi text-white" : "bg-key"}`} aria-label={`Dart ${k + 1}: ${d.label}${watch ? "" : ", antippen zum Korrigieren"}`}>
                      {d.label}
                    </button>
                  );
                })}
                <span className="sc-sum num text-center text-[24px] font-extrabold">{kept ? kept.scored : shown.currentDarts.reduce((s, d) => s + d.points, 0)}</span>
              </div>
            </>
          )}
        </div>

        {!finished && watch ? (
          <WatchPanel onTakeOver={watch} />
        ) : !finished ? (
          <div className="pad mt-auto flex flex-col gap-1.5">
            <div className={`pad-keys relative flex flex-col gap-1.5 ${botToThrow ? "pointer-events-none opacity-40" : ""}`} aria-hidden={botToThrow ? true : undefined}>
              <Keypad mult={mult} setMult={setMult} onDart={throwDart} onUndo={back} />
            </div>
            {botToThrow && (
              <div className="pad-bot flex items-center justify-between gap-2 px-1">
                <span className="blink text-[14px] font-bold uppercase tracking-wide text-hi">{name(game.players.indexOf(botToThrow))} wirft …</span>
                <button onClick={undoMine} className="pointer-events-auto min-h-[40px] text-[15px] font-semibold text-link">
                  Meinen letzten Dart zurück
                </button>
              </div>
            )}
          </div>
        ) : (
          <Result state={state} stats={stats} game={game} name={name} next={next} onBack={onBack} fixing={fixLast !== null} onUndo={locked ? null : (fixLast ?? undoMine)} />
        )}
      </div>
      )}

      {flash && (
        <div key={flash.key} className={`flash ${live ? "" : "on-keys"}`} onAnimationEnd={(e) => e.target === e.currentTarget.firstChild && setFlash(null)}>
          <div className={`burst plate grit w-full max-w-[380px] px-4 py-6 text-center shadow-2xl ${flash.kind === "bust" ? "!bg-[#3a1416]" : ""}`}>
            <span className="streak w-[150px]" style={{ top: 6, left: -20, height: 18, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
            <span className="streak w-[140px]" style={{ bottom: 10, right: -24, height: 16, background: "linear-gradient(90deg,#7b4dff,#d63cf0)" }} />
            {flash.sub && <div className="relative text-[18px] font-semibold text-cy">{flash.sub}</div>}
            <div className={`chalk chalkw relative inline-block font-extrabold leading-none tracking-[.04em] ${flash.kind === "180" ? "text-[88px]" : "text-[56px]"}`}>{flash.text}</div>
          </div>
        </div>
      )}

      {history && <History game={game} state={state} name={name} onClose={() => setHistory(false)} onPick={watch || locked ? null : (turn, dart) => (setEdit({ turn, dart }), setHistory(false))} />}
    </div>
  );
}

export function Keypad({ mult, setMult, onDart, onUndo }: { mult: Multiplier; setMult: (m: Multiplier) => void; onDart: (seg: number, m: Multiplier) => void; onUndo: () => void }) {
  const key = "kp num rounded-lg bg-key text-[19px] font-bold shadow-[0_1px_0_rgba(0,0,0,0.12)] active:scale-95 transition";
  return (
    <>
      <div className="grid grid-cols-3 gap-1.5">
        <button ref={haptic} onClick={() => setMult(mult === 2 ? 1 : 2)} aria-pressed={mult === 2} className={`${key} kp-word !text-[17px] uppercase ${mult === 2 ? "!bg-cy text-plate ring-2 ring-plate" : "text-link"}`}>
          Double
        </button>
        <button ref={haptic} onClick={() => setMult(mult === 3 ? 1 : 3)} aria-pressed={mult === 3} className={`${key} kp-word !text-[17px] uppercase ${mult === 3 ? "!bg-hi text-white ring-2 ring-plate" : "text-hi"}`}>
          Triple
        </button>
        <button ref={haptic} onClick={onUndo} className={`${key} kp-word !text-[17px] uppercase`}>
          Zurück
        </button>
      </div>
      <div className="pad-numbers grid grid-cols-5 gap-1.5">
        {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
          <button ref={haptic} key={n} onClick={() => onDart(n, mult)} className={key}>
            {n}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <button ref={haptic} onClick={() => onDart(0, 0)} className={key} aria-label="0, daneben">
          0
        </button>
        <button ref={haptic} onClick={() => onDart(25, mult === 2 ? 2 : 1)} className={key}>
          25
        </button>
        <button ref={haptic} onClick={() => onDart(25, 2)} className={`${key} uppercase`} aria-label="Bull, 50 Punkte">
          Bull <span className="text-[.72em] font-semibold text-mut">50</span>
        </button>
      </div>
    </>
  );
}

/** The result as it is read out: the winner's legs or sets first, so "WINNER" never stands above a 0 : 1. */
export function winnerFirst(score: number[], winner: number): number[] {
  return [score[winner], ...score.filter((_, i) => i !== winner)];
}

/** Takes back the last dart of a finished match (`fixing`: asks for its right value), or says why that is not possible any more. */
export function UndoResult({ fixing, onUndo }: { fixing: boolean; onUndo: (() => void) | null }) {
  if (!onUndo) return <p className="self-center px-1 text-[13px] leading-snug text-mut">Steht fest, weil das nächste Match schon läuft. Zum Ändern dort erst alle Darts zurücknehmen.</p>;
  return (
    <Button kind="plain" onClick={onUndo} className="!px-2 !text-[15px]">
      {fixing ? "Letzten Dart ändern" : "Letzter Dart zurück"}
    </Button>
  );
}

function Result({ state, stats, game, name, next, onBack, fixing, onUndo }: { state: MatchState; stats: ReturnType<typeof matchStats>; game: Game; name: (i: number) => string; next?: Props["next"]; onBack: () => void; fixing: boolean; onUndo: (() => void) | null }) {
  const w = state.winner!;
  const score = game.settings.setsToWin > 0 ? state.sets : state.legsTotal;
  const report = game.players.length > 1 ? matchReport({ seed: game.id, names: game.players.map((_, i) => name(i)), winner: w, score, stats, start: game.settings.start }) : "";
  return (
    <div className="result mt-1 flex flex-col gap-2.5">
      <div className="result-col">
      <div className="result-plate plate grit px-3 pb-5 pt-5 text-center shadow-[0_10px_30px_rgba(0,0,0,0.25)]">
        <span className="streak w-[150px]" style={{ top: 6, left: -20, height: 18, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
        <span className="streak w-[80px]" style={{ top: 16, right: 18, height: 12, background: "#d63cf0", opacity: 0.8, animationDelay: ".1s" }} />
        <span className="streak w-[140px]" style={{ bottom: 10, right: -24, height: 16, background: "linear-gradient(90deg,#7b4dff,#d63cf0)", animationDelay: ".2s" }} />
        <span className="streak w-[70px]" style={{ bottom: 30, left: 20, height: 10, background: "#2f7bff", opacity: 0.7, animationDelay: ".25s" }} />
        <div className="relative text-[18px] font-semibold text-cy">{name(w)}</div>
        <div className="zoom relative">
          <span className="result-word chalk chalkw inline-block text-[64px] font-extrabold leading-none tracking-[.04em]">WINNER</span>
        </div>
        <div className="num chalk relative mt-2 text-[30px] font-extrabold">
          {winnerFirst(score, w).map((n, i) => (
            <span key={i}>
              {i > 0 && <span className="text-cy"> : </span>}
              {n}
            </span>
          ))}
        </div>
      </div>
      {game.players.length > 1 && (
        <div className="order-2 up plate grit flex" style={{ animationDelay: ".7s" }}>
          <span className="w-1.5 shrink-0 bg-cy" />
          <div className="relative px-3.5 pb-3 pt-2.5">
            <div className="text-[11px] font-extrabold tracking-[.08em] text-cy">SPIELBERICHT</div>
            <p className="mt-1.5 text-[14px] font-medium leading-snug">{report}</p>
          </div>
        </div>
      )}
      </div>
      <div className="result-col">
      <div className="order-1 up overflow-hidden rounded-[10px] bg-card" style={{ animationDelay: ".4s" }}>
        <table className="num w-full text-[14px] side:text-[15px]">
          <thead>
            <tr className="text-[12px] text-mut">
              <th className="px-3 py-2 text-left font-semibold">Statistik</th>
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
                  <td key={i} className={`px-3 py-2 text-right ${i === w ? "font-extrabold" : "font-semibold"}`}>
                    {(f as (i: number) => string)(i)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MatchBadges game={game} name={name} />
      {/* Always in sight, however many badges there are. */}
      <div className="result-actions order-4 flex flex-col gap-2">
        {next && (
          <Button onClick={next.onClick} className="uppercase tracking-wide">
            {next.label}
          </Button>
        )}
        <div className="grid grid-cols-2 gap-2">
          <UndoResult fixing={fixing} onUndo={onUndo} />
          <Button kind="plain" onClick={onBack} className="!px-2 !text-[15px]">
            Zur Übersicht
          </Button>
        </div>
      </div>
      </div>
    </div>
  );
}

function History({ game, state, name, onClose, onPick }: { game: Game; state: MatchState; name: (i: number) => string; onClose: () => void; onPick: ((turn: number, dart: number) => void) | null }) {
  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-app" role="dialog" aria-label="Verlauf">
      <div className="safe-top safe-x mx-auto flex w-full items-center justify-between pb-2 side:max-w-[900px]">
        <h2 className="text-[22px] font-bold">Verlauf</h2>
        <button onClick={onClose} className="min-h-[44px] text-[17px] font-semibold text-link">
          Fertig
        </button>
      </div>
      <div className="safe-x mx-auto w-full flex-1 overflow-y-auto pb-10 side:max-w-[900px]">
        {onPick && <p className="pb-2 text-[13px] text-mut">Tippe auf einen Dart, um ihn zu korrigieren. Alles danach wird neu berechnet.</p>}
        {[...state.legs].reverse().map((leg, li) => (
          <div key={li} className="mb-4">
            <div className="pb-1 text-[13px] font-semibold uppercase text-mut">
              {game.settings.setsToWin > 0 ? `Set ${leg.set + 1} · ` : ""}Leg {leg.leg + 1}
              {leg.winner !== null ? ` · ${name(leg.winner)}` : ""}
            </div>
            <div className="overflow-hidden rounded-[10px] bg-card">
              {[...leg.turns].reverse().map((t) => (
                <div key={t.index} className="flex items-center gap-2 border-t border-line px-3 py-2 first:border-t-0">
                  <span className="w-20 truncate text-[14px] text-mut">{name(t.player)}</span>
                  <div className="flex flex-1 gap-1.5">
                    {t.turn.kind === "darts" ? (
                      t.turn.darts.map((d, di) => (
                        <button key={di} onClick={() => onPick?.(t.index, di)} disabled={!onPick} className="num min-h-[36px] min-w-[52px] rounded-lg bg-fill px-2 text-[15px] font-semibold">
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

/** Badges earned in this match, per person. */
export function MatchBadges({ game, name }: { game: Game; name: (i: number) => string }) {
  const rows = game.players.map((pid, i) => ({ i, badges: isBot(pid) ? [] : matchBadges(pid, game) })).filter((r) => r.badges.length > 0);
  if (rows.length === 0) return null;
  return (
    <div className="order-3 up flex flex-wrap gap-x-4 gap-y-2 side:order-5 side:flex-col" style={{ animationDelay: ".9s" }}>
      <div className="w-full px-1 text-[11px] font-extrabold tracking-[.08em] text-mut">ABZEICHEN IN DIESEM MATCH</div>
      {rows.map((r) => (
        <div key={r.i} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 side:flex-col side:items-start">
          {game.players.length > 1 && <span className="px-1 text-[13px] font-semibold">{name(r.i)}</span>}
          <BadgeChips badges={r.badges} />
        </div>
      ))}
    </div>
  );
}
