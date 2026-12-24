"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { makeScore, type Multiplier } from "@/vision/board";
import { addDart, bestOfLegs, correctDart, dartAt, undo, type Dart, type Turn } from "@/game/x01";
import { ATC_TARGETS, CRICKET_NUMBERS, CRICKET_SIGNS, MODE_INFO, MODE_LABEL, NINE_ATTEMPTS, SCORE99_TURNS, aimPlan, atcTarget, bobsTarget, modeAim, modeTurnEnd, playMode, shanghaiTarget, type GameMode, type ModeMatch, type ModeOptions, type ModeTurn } from "@/game/modes";
import { spreadForAverage, throwAt } from "@/game/bot";
import { botLevel, isBot } from "@/logic/bots";
import { withResult } from "@/logic/evening";
import { useRanks } from "@/logic/useRanks";
import { keepAwake } from "@/lib/camera";
import type { Game, Player } from "@/data/types";
import { Button } from "./bits";
import { Flag } from "./Flag";
import { Keypad, MatchBadges, UndoResult, winnerFirst } from "./Scoring";
import { WatchPanel } from "./WatchPanel";
import { GameMenu } from "./GameMenu";
import { TvHeader, TvRow } from "./TvBoard";
import { suggestCheckout } from "@/game/checkout";
import { callPhrase, requirePhrase } from "@/game/caller";
import { callerLang, say } from "@/lib/caller";
import { useCameraCounts, useCheckoutPref } from "@/lib/viewPrefs";
import { CameraScreen } from "./camera/CameraScreen";
import { NextVisit } from "./camera/NextVisit";
import { TakeBack } from "./camera/TakeBack";
import { forgetTurns, reportTyped, useCameraVisits } from "./camera/useCameraVisits";
import { usePause } from "./usePause";

type Props = {
  game: Game;
  players: Map<string, Player>;
  title: string;
  onSave: (g: Game) => void;
  onBack: () => void;
  next?: { label: string; onClick: () => void } | null;
  /** Another phone counts this game: show it read-only, with this to take over. */
  watch?: (() => void) | null;
  /** The result can no longer be changed: a match that depends on it is already being played. */
  locked?: boolean;
};

type Flash = { key: number; text: string; sub?: string } | null;

/** Scoring screen for Cricket, Around the Clock and Shanghai. */
export default function ModeScoring({ game, players, title, onSave, onBack, next, watch, locked }: Props) {
  const mode = game.mode as Exclude<GameMode, "x01">;
  const modeName = game.modeOpts?.atcDoubles ? "Doppel-Runde" : MODE_LABEL[mode];
  const opts = useMemo(() => game.modeOpts ?? {}, [game.modeOpts]);
  const [mult, setMult] = useState<Multiplier>(1);
  const [edit, setEdit] = useState<{ turn: number; dart: number } | null>(null);
  // Who only watches cannot correct anything, also not once the match is over.
  if (watch && edit) setEdit(null);
  const [flash, setFlash] = useState<Flash>(null);
  const state = useMemo(() => playMode(mode, opts, game.settings.legsToWin, game.players.length, game.turns, game.starter), [mode, opts, game]);
  /** The turn that was finished last stays on the screen for a moment, and while one of its darts is being corrected. */
  const closed = state.legs.flatMap((l) => l.turns).findLast((t) => !t.open) ?? null;
  const paused = usePause(game.id, closed, state.currentDarts.length > 0);
  const kept = closed && (paused || edit?.turn === closed.index) ? closed : null;
  /** What is shown; `state` is what counts. */
  const shown = kept ? modeTurnEnd(state, kept) : state;
  const ranks = useRanks();
  const name = (i: number) => players.get(game.players[i])?.name ?? `Spieler ${i + 1}`;

  useEffect(() => {
    let lock: { release: () => void } | null = null;
    void keepAwake().then((l) => (lock = l));
    return () => lock?.release();
  }, []);

  const show = (text: string, sub: string) => setFlash((f) => ({ key: (f?.key ?? 0) + 1, text, sub }));
  /** A finished turn was not announced yet, because the station could not see one of its darts. */
  const owed = useRef(false);

  const save = (turns: Turn[], hidden = false) => {
    const g = withResult({ ...game, turns });
    const after = playMode(mode, opts, g.settings.legsToWin, g.players.length, g.turns, g.starter);
    const lastTurn = after.legs.flatMap((l) => l.turns).at(-1);
    const before = state.legs.flatMap((l) => l.turns).find((t) => t.index === lastTurn?.index);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const nine = lastTurn?.nine;
    const late = owed.current && !hidden;
    owed.current = hidden;
    if (nine && hidden) {
      // the score comes once every dart was seen
    } else if (turns.length >= game.turns.length && lastTurn && !lastTurn.open && nine) {
      if (nine.over !== before?.nine?.over || nine.out !== before?.nine?.out || before?.open !== false || late) announceNine(after, lastTurn);
    } else if (turns.length >= game.turns.length && lastTurn && !lastTurn.open) {
      const lang = callerLang();
      if (lastTurn.shanghai && before?.shanghai) {
        // announced before: the camera only looked again
      } else if (lastTurn.shanghai) {
        show("SHANGHAI", name(lastTurn.player));
        say([callPhrase({ kind: "shanghai", name: name(lastTurn.player) }, lang)]);
      } else if (sum(after.legsTotal) > sum(state.legsTotal)) {
        if (after.winner === null) show("LEG WIN", name(lastTurn.player));
        if (game.players.length > 1) say([callPhrase({ kind: "leg", name: name(lastTurn.player), leg: sum(state.legsTotal), set: false, match: after.winner !== null }, lang)]);
      }
    }
    if (turns !== game.turns) onSave(g);
  };

  /** 9 Darts Double Out: the score of the turn, and how the attempt went. */
  const announceNine = (after: ModeMatch, t: ModeTurn) => {
    const s = after.leg;
    if (!t.nine || s.kind !== "nine") return;
    const { out, bust, over, target } = t.nine;
    const lang = callerLang();
    const phrases = [out ? { text: lang === "de" ? `${target} gecheckt!` : `Game shot! ${target}.`, slow: true } : callPhrase(bust ? { kind: "bust" } : { kind: "score", points: t.darts.reduce((x, d) => x + d.points, 0) }, lang)];
    if (after.winner === null) {
      if (suggestCheckout(s.left, 3)) phrases.push(requirePhrase(name(t.player), s.left, lang));
      if (over) show(out ? "CHECK!" : `ZURÜCK AUF ${s.target}`, out ? `${target} geschafft, weiter mit ${s.target}` : `${target} nicht geschafft`);
      else if (bust) show("BUST", "Überworfen");
    }
    say(phrases);
  };

  const camera = useCameraCounts() && !watch && !locked;
  const count = useCameraVisits(game, camera, (turns, hidden) => save(turns, hidden));

  const throwDart = (segment: number, m: Multiplier) => {
    const d: Dart = segment === 0 ? makeScore(0, 0) : makeScore(segment, segment === 25 && m === 3 ? 2 : m);
    setMult(1);
    if (edit !== null) {
      reportTyped(game.id, edit.turn, edit.dart, d);
      save(correctDart(game.turns, edit.turn, edit.dart, d));
      setEdit(null);
      return;
    }
    // While the last turn is still shown, the keys are there already, but these darts are not for them.
    if (state.winner !== null || botNext) return;
    save(addDart(asX01(state), game.turns, d));
  };

  const undoMine = () => {
    let turns = game.turns;
    while (turns.length > 0) {
      const m = playMode(mode, opts, game.settings.legsToWin, game.players.length, turns, game.starter);
      const last = m.legs.flatMap((l) => l.turns).at(-1);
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
  const lastDarts = camera && lastTurn?.index === game.turns.length - 1 ? lastTurn.darts.length : 0;
  const fixLast = lastDarts > 0 ? () => setEdit({ turn: game.turns.length - 1, dart: lastDarts - 1 }) : null;
  const dropTurn = (turn: number) => {
    forgetTurns(game.id, turn);
    save(game.turns.slice(0, turn));
  };

  const botNext = state.winner === null && state.current !== null && isBot(game.players[state.current]) && edit === null && !watch && !count.visit ? game.players[state.current] : null;
  const botThrow = useEffectEvent((id: string) => save(addDart(asX01(state), game.turns, throwAt(modeAim(state, opts), spreadForAverage(botLevel(id))))));
  const botToThrow = paused ? null : botNext;
  const firstOfTurn = state.currentDarts.length === 0;
  useEffect(() => {
    if (!botToThrow) return;
    const timer = setTimeout(() => botThrow(botToThrow), firstOfTurn ? 900 : 800);
    return () => clearTimeout(timer);
  }, [botToThrow, game.turns, firstOfTurn]);

  const finished = state.winner !== null && edit === null && !kept;
  const titleNames = game.players.length <= 2 ? game.players.map((_, i) => name(i)) : null;
  const hint = hintFor(shown, opts);
  const checkoutPref = useCheckoutPref();
  // Only "9 Darts Double Out" shows ways to finish; the other games show the field that is next.
  const finishing = state.leg.kind === "nine";
  const plan = kept || (finishing && checkoutPref === "off") ? null : aimPlan(state, opts, checkoutPref === "off" ? undefined : checkoutPref);

  const live = camera && !finished && edit === null;
  const shownTurn = kept?.index ?? game.turns.length - (state.currentDarts.length > 0 ? 1 : 0);
  /** The dart of the turn on the screen that is being corrected. */
  const editing = edit?.turn === shownTurn ? edit.dart : null;
  const cameraScreen = () => {
    const seen = count.turn === null ? null : (state.legs.flatMap((l) => l.turns).find((t) => t.index === count.turn) ?? null);
    const turn = seen ?? kept;
    const at = turn?.player ?? state.current ?? 0;
    const closed = !!turn && !turn.open;
    const view = closed ? modeTurnEnd(state, turn) : state;
    const nine = turn?.nine;
    const s = view.leg;
    const won = closed && state.legs.some((l) => l.winner !== null && l.turns.at(-1)?.index === turn.index);
    return (
      <CameraScreen
        count={count}
        at={at}
        seats={game.players.map((pid, i) => ({ id: pid, player: players.get(pid), rank: ranks.get(pid), value: valueOf(view, opts, i), won: [state.legsTotal[i]] }))}
        board={s.kind === "cricket" ? <CricketBoard state={{ ...view, current: at }} game={game} players={players} ranks={ranks} /> : undefined}
        label={s.kind === "nine" ? `Von ${s.target}` : s.kind === "atc" ? "Nächstes Ziel" : "Punkte"}
        before={nine && nine.left !== nine.before ? String(nine.before) : null}
        figure={s.kind === "nine" ? { label: "Basis", value: String(s.base) } : null}
        plan={closed || count.held ? null : plan}
        note={s.kind === "nine" ? `Versuch ${Math.min(NINE_ATTEMPTS, s.attempts + 1)} von ${NINE_ATTEMPTS}` : s.kind === "atc" ? null : hintFor(view, opts)}
        onStarter={game.turns.length === 0 && game.players.length > 1 && !game.players.some(isBot) ? (i) => onSave({ ...game, starter: i }) : null}
        typed={seen ? count.typed : view.currentDarts}
        sum={s.kind === "nine"}
        nextName={closed && state.current !== null && game.players.length > 1 ? name(state.current) : null}
        over={won || nine?.out ? "won" : nine?.bust ? "bust" : null}
        bot={botToThrow ? name(game.players.indexOf(botToThrow)) : null}
      />
    );
  };

  return (
    <div className="scoring safe-x relative mx-auto flex h-[100dvh] w-full max-w-[1400px] flex-col gap-2.5 overflow-hidden pb-[max(env(safe-area-inset-bottom),12px)] pt-[max(calc(env(safe-area-inset-top)+8px),16px)]">
      <div className="sc-top flex items-center justify-between gap-2">
        <GameMenu running={game.turns.length > 0 && state.winner === null && !watch} resumable={!!game.tournamentId} x01={finishing} rules={`${game.modeOpts?.atcDoubles ? "D1 bis D20 und Bull der Reihe nach, nur Doppel zählen." : MODE_INFO[mode]}${mode === "cricket" ? ` ${CRICKET_SIGNS}` : ""}`} camera={watch ? null : camera} onLeave={onBack} />
        <span className={`min-w-0 truncate ${live ? "hidden side:inline" : ""} text-[13px] font-bold uppercase tracking-wide text-mut side:text-[14px]`}>
          <span className="hidden side:inline">{title} · </span>
          {modeName}
        </span>
        {live ? (
          <span className="flex shrink-0 gap-2">
            <TakeBack last={lastTurn ? { index: lastTurn.index, name: name(lastTurn.player), darts: lastTurn.darts } : null} onFix={(turn, dart) => setEdit({ turn, dart })} onDrop={dropTurn} />
            <NextVisit count={count} />
          </span>
        ) : (
          <span className="hidden side:block" />
        )}
      </div>

      {live ? (
        cameraScreen()
      ) : (
      <div className={`scoring-grid grid gap-2.5 ${finished ? "is-done" : ""} ${state.leg.kind === "cricket" ? "is-cricket" : ""}`}>
        <div className="flex flex-col gap-2.5">
          <div className="title-plate plate grit flex items-stretch">
            <span className="w-2 shrink-0 bg-cy" />
            <span className="streak w-[120px]" style={{ top: -2, left: 40, background: "linear-gradient(90deg,#d63cf0,#7b4dff)" }} />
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
                  modeName
                )}
              </h1>
              <div className="truncate text-[13px] font-medium text-cy">{title}</div>
            </div>
          </div>

          {shown.leg.kind === "cricket" ? <CricketBoard state={shown} game={game} players={players} ranks={ranks} /> : <TargetBoard state={shown} game={game} players={players} ranks={ranks} />}

          {!finished && (
            <>
              {(hint || edit !== null) && (
                <div className={`sc-slot contents ${hint ? "" : "no-hint"}`}>
                  {hint && <div className={`sc-note px-1 text-[13px] font-bold uppercase tracking-wide text-mut ${edit !== null ? "sc-off" : ""}`}>{hint}</div>}
                  {edit !== null && (
                    <div className="sc-note order-1 px-1 text-[13px] font-bold text-hi">
                      Statt {dartAt(game.turns, edit.turn, edit.dart)?.label}: Tippe den richtigen Wert ein. „Zurück“ bricht ab.
                    </div>
                  )}
                </div>
              )}
              <div className="sc-darts grid grid-cols-3 gap-1.5">
                {[0, 1, 2].map((k) => {
                  const d = shown.currentDarts[k];
                  const way = plan?.[k - shown.currentDarts.length];
                  if (!d)
                    return (
                      <div key={k} className={`flex min-h-[52px] items-center justify-center rounded-lg border-[1.5px] ${way ? `num is-plan text-[21px] font-extrabold ${!kept && k === shown.currentDarts.length ? "is-next" : ""}` : `border-dashed text-[13px] font-semibold text-mut ${!kept && k === shown.currentDarts.length ? "border-hi" : "border-mut/50"}`}`} aria-label={way ? `Dart ${k + 1}, Vorschlag ${way}` : undefined}>
                        {way ?? `Dart ${k + 1}`}
                      </div>
                    );
                  return (
                    <button key={k} disabled={!!watch} onClick={() => setEdit(editing === k ? null : { turn: shownTurn, dart: k })} className={`num up min-h-[52px] rounded-lg text-[21px] font-extrabold ${editing === k ? "bg-hi text-white" : "bg-key"}`} aria-label={`Dart ${k + 1}: ${d.label}${watch ? "" : ", antippen zum Korrigieren"}`}>
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {!finished && watch ? (
          <WatchPanel onTakeOver={watch} />
        ) : !finished ? (
          <div className="pad mt-auto flex flex-col gap-1.5">
            <div className={`pad-keys flex flex-col gap-1.5 ${botToThrow ? "pointer-events-none opacity-40" : ""}`} aria-hidden={botToThrow ? true : undefined}>
              <Keypad mult={mult} setMult={setMult} onDart={throwDart} onUndo={() => (edit !== null ? setEdit(null) : undoMine())} />
            </div>
            {botToThrow && (
              <div className="pad-bot flex items-center justify-between gap-2 px-1">
                <span className="blink text-[14px] font-bold uppercase tracking-wide text-hi">{name(game.players.indexOf(botToThrow))} wirft …</span>
                <button onClick={undoMine} className="min-h-[40px] text-[15px] font-semibold text-link">
                  Meinen letzten Dart zurück
                </button>
              </div>
            )}
          </div>
        ) : (
          <ModeResult state={state} game={game} name={name} next={next} onBack={onBack} fixing={fixLast !== null} onUndo={locked ? null : (fixLast ?? undoMine)} />
        )}
      </div>
      )}

      {flash && (
        <div key={flash.key} className={`flash ${live ? "" : "on-keys"}`} onAnimationEnd={(e) => e.target === e.currentTarget.firstChild && setFlash(null)}>
          <div className="burst plate grit w-full max-w-[380px] px-4 py-6 text-center shadow-2xl">
            <span className="streak w-[150px]" style={{ top: 6, left: -20, height: 18, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
            {flash.sub && <div className="relative text-[18px] font-semibold text-cy">{flash.sub}</div>}
            <div className="chalk chalkw relative inline-block text-[52px] font-extrabold leading-none tracking-[.04em]">{flash.text}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The X01 helpers only look at whose turn it is and the open darts. */
function asX01(m: ModeMatch) {
  return { winner: m.winner, currentDarts: m.currentDarts } as Parameters<typeof addDart>[0];
}

/** The big number of a player: the next target, or the points. */
function valueOf(m: ModeMatch, opts: ModeOptions, i: number): string {
  const s = m.leg;
  if (s.kind === "nine") return String(s.left);
  if (s.kind !== "atc") return String(s.score[i]);
  const t = atcTarget(s.progress[i]);
  return t === null ? "✓" : t === 25 ? "Bull" : `${opts.atcDoubles ? "D" : ""}${t}`;
}

function fieldName(t: number, double = false): string {
  if (t === 25) return double ? "Bull" : "25 oder Bull";
  return double ? `D${t}` : String(t);
}

function hintFor(m: ModeMatch, opts: ModeOptions): string | null {
  if (m.current === null) return null;
  const s = m.leg;
  if (s.kind === "atc") {
    const t = atcTarget(s.progress[m.current]);
    return t === null ? null : `Ziel: ${fieldName(t, opts.atcDoubles)}`;
  }
  if (s.kind === "nine") return `Versuch ${s.attempts + 1}/${NINE_ATTEMPTS} · Aufnahme ${s.turnsDone + 1}/3 · Basis ${s.base}`;
  if (s.kind === "score") {
    const n = s.turnsDone[m.current];
    if (s.variant === "bobs27") return `Runde ${n + 1} von 21 · Ziel: ${fieldName(bobsTarget(n), true)}`;
    return `Aufnahme ${n + 1} von ${SCORE99_TURNS} · Ziel: 20`;
  }
  if (s.kind === "shanghai") {
    const n = s.turnsDone[m.current];
    return `Runde ${n + 1}${n < s.rounds ? ` von ${s.rounds}` : " (Verlängerung)"} · Ziel: ${shanghaiTarget(n)}`;
  }
  return null;
}

type BoardProps = { state: ModeMatch; game: Game; players: Map<string, Player>; ranks: Map<string, number> };

function NameCell({ pid, players, ranks, active }: { pid: string; players: Map<string, Player>; ranks: Map<string, number>; active: boolean }) {
  const p = players.get(pid);
  const rank = ranks.get(pid);
  return (
    <span className={`flex w-full min-w-0 items-center justify-center gap-1.5 rounded-[3px] bg-white px-1.5 py-1 text-[#1c1f26] ${active ? "shadow-[inset_0_-3px_0_#d63cf0]" : ""}`}>
      <Flag code={p?.flag} onLight showCode={false} />
      <span className="tv-cname truncate text-[17px] font-extrabold">
        {p?.name ?? "?"}
        {rank && <span className="tv-rank ml-1 text-[13px] font-semibold text-[#6b7180]">({rank})</span>}
      </span>
    </span>
  );
}

function Mark({ n }: { n: number }) {
  if (n <= 0) return <span className="inline-block h-6 w-6" />;
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-label={`${n} von 3`} className={`tv-mark ${n >= 3 ? "text-cy" : "text-white"}`}>
      <path d="M6 18L18 6" />
      {n >= 2 && <path d="M6 6l12 12" />}
      {n >= 3 && <circle cx="12" cy="12" r="10" strokeWidth="2" />}
    </svg>
  );
}

function CricketBoard({ state, game, players, ranks }: BoardProps) {
  if (state.leg.kind !== "cricket") return null;
  const s = state.leg;
  const n = game.players.length;
  return (
    <div className="tv-board plate grit num overflow-hidden">
      <div className="grid items-end gap-x-1 border-b border-plate-line px-2 pb-1.5 pt-2" style={{ gridTemplateColumns: `var(--tv-field) repeat(${n}, minmax(0, 1fr))` }}>
        <span />
        {game.players.map((pid, i) => (
          <div key={pid} className={`tv-chead relative flex min-w-0 flex-col items-center ${i === state.current ? "" : "opacity-80"}`}>
            <NameCell pid={pid} players={players} ranks={ranks} active={i === state.current} />
            <span className="text-[12px] font-semibold text-plate-mut">Legs {state.legsTotal[i]}</span>
            <span key={s.score[i]} className="tv-points pop text-[30px] font-bold leading-tight text-cy">{s.score[i]}</span>
            {i === state.current && <span className="absolute -bottom-1.5 left-1/4 right-1/4 h-1 bg-cy" />}
          </div>
        ))}
      </div>
      {CRICKET_NUMBERS.map((num, k) => {
        const closedAll = s.marks.every((m) => m[k] >= 3);
        return (
          <div key={num} className={`tv-line grid h-9 items-center gap-x-1 border-t border-plate-line px-2 first:border-t-0 ${closedAll ? "opacity-35" : ""}`} style={{ gridTemplateColumns: `var(--tv-field) repeat(${n}, minmax(0, 1fr))` }}>
            <span className="tv-field text-[18px] font-extrabold">{num === 25 ? "Bull" : num}</span>
            {game.players.map((pid, i) => (
              <span key={pid} className="flex justify-center">
                <Mark n={s.marks[i][k]} />
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function TargetBoard({ state, game, players, ranks }: BoardProps) {
  const s = state.leg;
  const solo = game.players.length === 1;
  if (s.kind === "cricket") return null;
  const cols = "var(--tv-legs) var(--tv-rest)";
  return (
    <div className="tv-board tv-target plate grit num">
      <TvHeader label={solo ? "Training" : bestOfLegs(state.legsToWin)} cols={cols}>
        <span className="text-center">{solo ? "" : "Legs"}</span>
        <span className="pr-3.5 text-right">{s.kind === "atc" ? "Ziel" : s.kind === "nine" ? `Von ${s.target}` : "Punkte"}</span>
      </TvHeader>
      {game.players.map((pid, i) => {
        const active = i === state.current;
        const big = valueOf(state, game.modeOpts ?? {}, i);
        const bar = s.kind === "score" ? { steps: s.variant === "bobs27" ? 21 : SCORE99_TURNS, done: s.turnsDone[i] } : s.kind === "atc" ? { steps: ATC_TARGETS.length, done: s.progress[i] } : s.kind === "nine" ? { steps: NINE_ATTEMPTS, done: s.attempts } : null;
        return (
          <TvRow
            key={pid}
            player={players.get(pid)}
            rank={ranks.get(pid)}
            active={active}
            first={i === 0}
            cols={cols}
            below={
              bar && (
                <div className="tv-steps flex gap-[2px] px-4 pb-2">
                  {Array.from({ length: bar.steps }, (_, k) => (
                    <span key={k} className={`h-1.5 flex-1 rounded-sm ${k < bar.done ? "bg-[#1c1f26]" : k === bar.done && active ? "bg-[#d63cf0]" : "bg-[#d9dce2]"}`} />
                  ))}
                </div>
              )
            }
          >
            <span className="tv-small text-center text-[20px] font-medium">{solo ? "" : state.legsTotal[i]}</span>
            <span key={big} className="tv-big pop pr-3.5 text-right text-[31px] font-bold tracking-tight text-cy">
              {big}
            </span>
          </TvRow>
        );
      })}
    </div>
  );
}

function ModeResult({ state, game, name, next, onBack, fixing, onUndo }: { state: ModeMatch; game: Game; name: (i: number) => string; next?: Props["next"]; onBack: () => void; fixing: boolean; onUndo: (() => void) | null }) {
  const w = state.winner!;
  const rows = summary(state);
  const solo = game.players.length === 1;
  return (
    <div className="result mt-1 flex flex-col gap-2.5">
      <div className="result-col">
      <div className="result-plate plate grit px-3 pb-5 pt-5 text-center shadow-[0_10px_30px_rgba(0,0,0,0.25)]">
        <span className="streak w-[150px]" style={{ top: 6, left: -20, height: 18, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
        <span className="streak w-[140px]" style={{ bottom: 10, right: -24, height: 16, background: "linear-gradient(90deg,#7b4dff,#d63cf0)", animationDelay: ".2s" }} />
        <div className="relative text-[18px] font-semibold text-cy">{solo ? (game.modeOpts?.atcDoubles ? "Doppel-Runde" : MODE_LABEL[state.mode]) : name(w)}</div>
        <div className="zoom relative">
          <span className="result-word chalk chalkw inline-block text-[64px] font-extrabold leading-none tracking-[.04em]">{solo ? soloResult(state) : "WINNER"}</span>
        </div>
        {solo ? <div className="relative mt-1 text-[14px] font-semibold text-plate-mut">{soloSub(state)}</div> : <div className="num chalk relative mt-2 text-[30px] font-extrabold">{winnerFirst(state.legsTotal, w).join(" : ")}</div>}
      </div>
      </div>
      <div className="result-col">
      <div className="order-1 up overflow-hidden rounded-[10px] bg-card" style={{ animationDelay: ".4s" }}>
        <table className="num w-full text-[14px] side:text-[15px]">
          <thead>
            <tr className="text-[12px] text-mut">
              <th className="px-3 py-2 text-left font-semibold">{MODE_LABEL[state.mode]}</th>
              {game.players.map((_, i) => (
                <th key={i} className="px-3 py-2 text-right font-semibold">
                  {name(i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, values]) => (
              <tr key={label} className="border-t border-line">
                <td className="px-3 py-2 text-mut">{label}</td>
                {values.map((v, i) => (
                  <td key={i} className={`px-3 py-2 text-right ${i === w ? "font-extrabold" : "font-semibold"}`}>
                    {v}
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

/** Numbers for the result table, per player. */
export function summary(m: ModeMatch): [string, string[]][] {
  const n = m.players;
  const darts = new Array(n).fill(0);
  const marks = new Array(n).fill(0);
  const hits = new Array(n).fill(0);
  let shanghais = new Array(n).fill(0);
  for (const leg of m.legs)
    for (const t of leg.turns) {
      darts[t.player] += t.darts.length;
      if (t.shanghai) shanghais = shanghais.map((x, i) => (i === t.player ? x + 1 : x));
      for (const d of t.darts) {
        if ((CRICKET_NUMBERS as readonly number[]).includes(d.segment)) marks[t.player] += d.multiplier;
        if (d.multiplier > 0) hits[t.player]++;
      }
    }
  const fmt = (x: number) => x.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt1 = (x: number) => x.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const s = m.leg;
  if (s.kind === "cricket")
    return [
      ["Punkte (letztes Leg)", s.score.map(String)],
      ["Marks pro Runde", marks.map((x, i) => (darts[i] ? fmt((x / darts[i]) * 3) : "–"))],
      ["Darts", darts.map(String)],
    ];
  if (s.kind === "nine")
    return [
      ["Höchste Zahl", [s.best ? String(s.best) : "–"]],
      ["Geschafft", [`${s.hits} von ${s.attempts}`]],
      ["Darts", darts.map(String)],
    ];
  if (s.kind === "score") {
    if (s.variant === "bobs27") {
      const doubles = new Array(n).fill(0);
      for (const leg of m.legs) {
        // Only the double of the round counts, not one that was hit by accident.
        const round = new Array(n).fill(0);
        for (const t of leg.turns) {
          const target = bobsTarget(round[t.player]++);
          doubles[t.player] += t.darts.filter((d) => d.multiplier === 2 && d.segment === target).length;
        }
      }
      return [
        ["Punkte", s.score.map(String)],
        ["Runden geschafft", s.turnsDone.map((x) => `${x} / 21`)],
        ["Doppel getroffen", doubles.map((x, i) => (darts[i] ? `${x} (${Math.round((x / darts[i]) * 100)} %)` : "–"))],
      ];
    }
    const t20 = new Array(n).fill(0);
    const bed = new Array(n).fill(0);
    for (const leg of m.legs)
      for (const t of leg.turns)
        for (const d of t.darts) {
          if (d.segment === 20 && d.multiplier === 3) t20[t.player]++;
          if (d.segment === 20) bed[t.player]++;
        }
    return [
      ["Punkte", s.score.map(String)],
      ["Average", s.score.map((x, i) => (darts[i] ? fmt1((x / darts[i]) * 3) : "–"))],
      ["Triple 20", t20.map(String)],
      ["In der 20", bed.map((x, i) => (darts[i] ? `${Math.round((x / darts[i]) * 100)} %` : "–"))],
    ];
  }
  if (s.kind === "atc")
    return [
      ["Darts", darts.map(String)],
      ["Fortschritt (letztes Leg)", s.progress.map((p) => `${p} / ${ATC_TARGETS.length}`)],
    ];
  return [
    ["Punkte (letztes Leg)", s.score.map(String)],
    ["Shanghais", shanghais.map(String)],
    ["Darts", darts.map(String)],
  ];
}

/** The big result of a one-player game. */
function soloResult(m: ModeMatch): string {
  const s = m.leg;
  if (s.kind === "nine") return s.best ? String(s.best) : "–";
  if (s.kind === "score" || s.kind === "shanghai" || s.kind === "cricket") return String(s.score[0]);
  const darts = m.legs.flatMap((l) => l.turns).reduce((x, t) => x + t.darts.length, 0);
  return `${darts}`;
}

function soloSub(m: ModeMatch): string {
  const s = m.leg;
  if (s.kind === "atc") return "Darts gebraucht";
  if (s.kind === "nine") return s.best ? `Höchste gecheckte Zahl, ${s.hits} von ${s.attempts} Versuchen geschafft` : `Keiner von ${s.attempts} Versuchen geschafft`;
  if (s.kind === "score" && s.variant === "bobs27") return s.score[0] < 0 ? `Unter 0 in Runde ${s.turnsDone[0]}` : "Punkte, alle 21 Runden geschafft";
  return "Punkte";
}
