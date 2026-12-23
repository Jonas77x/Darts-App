"use client";

import { useState } from "react";
import type { TrackedDart } from "@/vision/tracker";
import type { Dart } from "@/game/x01";
import type { Player } from "@/data/types";
import CorrectionDialog from "@/components/station/CorrectionDialog";
import { CameraSetup } from "@/components/station/CameraSetup";
import { LivePicture } from "@/components/station/LivePicture";
import { detector, type Correcting, type VisitView } from "@/lib/detector";
import { Flag } from "../Flag";
import { TvRow } from "../TvBoard";
import { BoardPicture, type Ring } from "./BoardPicture";
import { isUnsure, type CameraCount, type Question } from "./useCameraVisits";

/** One player as the camera view shows them. `value`: points left, points or the next target. */
export type Seat = { id: string; player?: Player; rank?: number; value: string; /** Sets and legs won, one cell each. */ won: number[] };

type Props = {
  count: CameraCount;
  seats: Seat[];
  /** Who stands at the board (still the same person until the darts are pulled). */
  at: number;
  /** Shown in place of the large number (Cricket board). */
  board?: React.ReactNode;
  /** Value at the start of the turn, struck through (X01). */
  before?: string | null;
  /** What the large number is: "Rest", "Punkte", "Ziel". */
  label: string;
  /** Small figure below it, e.g. the average. */
  figure?: { label: string; value: string } | null;
  /** What to throw at with the darts left, shown in the free dart boxes. */
  plan: string[] | null;
  /** Shown in the picture when there is nothing more important, e.g. the round. */
  note?: string | null;
  /** The game has not started: a tap on a name chooses who begins. */
  onStarter?: ((i: number) => void) | null;
  /** Darts of the turn that did not come from the camera (typed in, or a bot's). */
  typed: Dart[];
  /** Does the sum of the visit mean anything in this game? */
  sum: boolean;
  /** Who comes next once the darts are pulled. */
  nextName: string | null;
  /** The turn is over early: bust, or the leg is won. */
  over: "bust" | "won" | null;
  /** Name of the bot, while it throws. */
  bot: string | null;
};

const FREE = "rgba(255,255,255,0.16)";

/**
 * Scoring screen while the camera counts, built like a TV graphic: scoreboard
 * on top, the board from the front, a ribbon that says what is going on, and
 * below it what is left with the three darts beside it, large enough to read
 * from the oche. There is little to tap: a dart to correct it, or the field
 * when the station is not sure.
 */
export function CameraScreen(p: Props) {
  const { count, seats, at } = p;
  const { state, visit } = count;
  const [fixing, setFixing] = useState<Correcting | null>(null);
  const open = (visitId: number | null, dart: TrackedDart | null) => visitId !== null && setFixing(detector().correcting(visitId, dart));
  const question = count.questions[0];
  const asked = state.phase === "calibrate" || (state.phase === "auto" && state.search === null);
  const thrower = seats[at];
  // a win in question stays on the screen until it is answered, also once the darts are out
  const shown = visit ?? (count.held ? (state.done.at(-1) ?? null) : null);
  const slots: Slot[] = [...p.typed.map((score) => ({ score })), ...(shown?.darts ?? []).map((seen) => ({ score: seen.score, seen }))].slice(0, 3);
  const unsure = (s: Slot) => !!s.seen && (s.seen.id === question?.dart.id || (!p.over && isUnsure(s.seen)));
  const ring = [0, 1, 2].map((k) => {
    const s = slots[k];
    if (p.over && k < slots.length) return p.over === "won" ? "#34e07a" : "#ff5a5f";
    return s ? (unsure(s) ? "#ffe000" : "#ffffff") : k === slots.length ? "#d63cf0" : FREE;
  }) as Ring;
  const darts = <Darts slots={slots} unsure={unsure} plan={p.plan} onOpen={(d) => open(shown?.id ?? count.visitId, d)} />;
  const cols = [...thrower.won.map(() => "var(--cam-won)"), "var(--cam-value)"].join(" ");

  return (
    <>
      <div className={`cam num ${p.board ? "has-board" : ""}`}>
        {!p.board && seats.length > 1 && (
          <div className="cam-top tv-board plate grit" style={{ "--seats": seats.length } as React.CSSProperties}>
            {seats.map((s, i) => (
              <button key={s.id} disabled={!p.onStarter} onClick={() => p.onStarter?.(i)} className="block w-full text-left">
                <TvRow player={s.player} rank={s.rank} active={i === at} first={i === 0} cols={cols}>
                  {s.won.map((n, k) => (
                    <span key={k} className="tv-small text-center text-[20px] font-medium">
                      {n}
                    </span>
                  ))}
                  <span className="tv-big pr-3.5 text-right text-[30px] font-bold tracking-tight text-cy">{s.value}</span>
                </TvRow>
              </button>
            ))}
          </div>
        )}

        <div className="cam-mid">
          {asked ? (
            <div className="cam-picture" />
          ) : (
            <BoardPicture state={state} ring={ring}>
              {question && <Ask q={question} onOther={() => open(question.visitId, question.dart)} />}
            </BoardPicture>
          )}
          {p.board && darts}
        </div>

        <Ribbon {...p} thrown={slots.length} />

        {p.board ? (
          <div className="cam-board">{p.board}</div>
        ) : (
          <div className="cam-panel plate grit">
            <div className="cam-score">
              <span className="cam-label">
                {p.label}
                {p.before && <s className="ml-2 text-[1.35em] font-bold text-white/60">{p.before}</s>}
              </span>
              <span key={thrower.value} style={{ "--n": Math.max(2, thrower.value.length) } as React.CSSProperties} className={`cam-value pop ${p.over === "bust" ? "text-live" : p.over === "won" ? "text-[#34e07a]" : "text-cy"}`}>
                {thrower.value}
              </span>
              <span className="cam-figures">
                {p.sum && (
                  <span>
                    <span className="cam-label">Aufnahme</span> <b className="cam-sum">{total(p.typed, shown)}</b>
                  </span>
                )}
                {p.figure && (
                  <span>
                    <span className="cam-label">{p.figure.label}</span> <b>{p.figure.value}</b>
                  </span>
                )}
              </span>
            </div>
            {darts}
          </div>
        )}
      </div>

      {asked && <FullSetup count={count} />}
      {fixing && (
        <CorrectionDialog
          title={fixing.dart ? "Dart korrigieren" : "Dart hinzufügen"}
          image={fixing.image}
          view={fixing.view}
          tip={fixing.dart?.tip ?? null}
          others={fixing.others}
          onSave={(tip, score) => {
            detector().applyCorrection(fixing, tip, score);
            setFixing(null);
          }}
          onDelete={
            fixing.dart
              ? () => {
                  detector().deleteDart(fixing);
                  setFixing(null);
                }
              : undefined
          }
          onClose={() => setFixing(null)}
        />
      )}
    </>
  );
}

const total = (typed: Dart[], visit: VisitView | null) => typed.reduce((s, d) => s + d.points, 0) + (visit?.total ?? 0);

type Message = { text: string; sub?: string; tone?: "warn" | "good" | "plain" };

/** What everybody has to know right now; null while a player simply throws. */
function message({ count: { state, visit, held }, over, bot, nextName, onStarter }: Props): Message | null {
  if (state.phase === "error") return { text: "Kein Kamerabild", sub: state.error ?? undefined, tone: "warn" };
  if (state.phase === "off" || state.phase === "starting") return { text: "Kamera startet …", tone: "plain" };
  if (state.phase === "auto") {
    if (state.search === "notfound") return { text: "Ich finde die Scheibe nicht", sub: "Ganze Scheibe ins Bild, Darts raus, Licht an.", tone: "warn" };
    if (state.search === "found") return { text: "Gefunden, Handy ruhig halten", sub: state.hint ?? undefined, tone: "plain" };
    return { text: "Ich suche die Scheibe …", tone: "plain" };
  }
  if (state.ready) return { text: "Scheibe erkannt, los geht’s!", tone: "good" };
  // has to be read before the darts are pulled
  if (/verdeckt/.test(state.status)) return { text: state.status, tone: "warn" };
  if (state.notice) return { text: state.notice, tone: "plain" };
  if (bot) return { text: `${bot} wirft …` };
  if (held) return { text: "Checkout? Dart bitte bestätigen", tone: "warn" };
  if (/Kamera|gedreht|fehl/.test(state.status)) return { text: state.status, tone: "warn" };
  const next = nextName ? `Dann ${nextName}` : undefined;
  if (over === "won") return { text: "Leg gewonnen!", sub: next ?? "Darts ziehen", tone: "good" };
  if (over === "bust") return { text: "Überworfen, Darts ziehen", sub: next, tone: "warn" };
  if (visit && visit.phase !== "throwing") return { text: "Darts ziehen", sub: next };
  if (onStarter) return { text: "Wer beginnt?", sub: "Oben den Namen antippen" };
  return null;
}

/** The ribbon between board and score: who throws, or what to do now. */
function Ribbon(p: Props & { thrown: number }) {
  const m = message(p);
  const { player } = p.seats[p.at];
  const retry = p.count.state.phase === "error";
  return (
    <div className={`cam-ribbon is-${m?.tone ?? "live"}`} aria-live="polite">
      {m ? (
        <>
          <span className={`min-w-0 font-extrabold leading-[1.1] ${m.text.length > 34 ? "text-[0.77em]" : "text-[0.91em]"}`}>
            {m.text}
            {m.sub && m.tone && m.tone !== "good" && <span className="block pt-0.5 text-[0.68em] font-semibold leading-tight opacity-80">{m.sub}</span>}
          </span>
          {m.sub && (!m.tone || m.tone === "good") && <small>{m.sub}</small>}
          {retry && (
            <button onClick={() => void detector().start(true)} className="min-h-[40px] shrink-0 rounded-md bg-[#14171e] px-3 text-[15px] font-bold text-white">
              Nochmal
            </button>
          )}
        </>
      ) : (
        <>
          <span className="flex min-w-0 items-center gap-2.5 font-extrabold">
            <span className="truncate">{player?.name ?? "?"}</span>
            <Flag code={player?.flag} showCode={false} big />
          </span>
          <small>{p.note ?? `Dart ${Math.min(3, p.thrown + 1)}`}</small>
        </>
      )}
    </div>
  );
}

/** The station is not sure: one tap answers. */
function Ask({ q, onOther }: { q: Question; onOther: () => void }) {
  return (
    <div className="cam-ask" data-choice>
      <div className="text-[17px] font-extrabold">{q.title}: Welches Feld?</div>
      <div className="mt-2 grid grid-flow-col auto-cols-fr gap-2">
        {q.choices.map((c) => (
          <button key={c.score.label} onClick={() => detector().pickField(q.visitId, q.dart, c)} className="num min-h-[60px] rounded-lg bg-acc text-[28px] font-extrabold text-acc-ink">
            {c.score.label}
          </button>
        ))}
        <button onClick={onOther} className="min-h-[60px] rounded-lg bg-white/15 text-[15px] font-bold">
          Anderes
        </button>
      </div>
    </div>
  );
}

function DartIcon() {
  return (
    <svg viewBox="0 0 64 16" className="w-[52px] max-w-[60%]" fill="currentColor" aria-hidden="true">
      <path d="M0 8l18-1v2z" />
      <rect x="18" y="5.6" width="17" height="4.8" rx="1.5" />
      <rect x="35" y="7" width="10" height="2" />
      <path d="M43 8l7-7h13l-4 7 4 7H50z" />
    </svg>
  );
}

type Slot = { score: Dart; seen?: TrackedDart };

/** The three darts below each other: what to throw at, then what was thrown. */
function Darts({ slots, unsure, plan, onOpen }: { slots: Slot[]; unsure: (s: Slot) => boolean; plan: string[] | null; onOpen: (dart: TrackedDart | null) => void }) {
  return (
    <div className="cam-darts">
      {[0, 1, 2].map((k) => {
        const s = slots[k];
        const way = plan?.[k - slots.length];
        const next = k === slots.length ? "is-next" : "";
        const asks = !!s && unsure(s);
        return (
          <button
            key={`${k}${s ? s.score.label : ""}`}
            disabled={!!s && !s.seen}
            onClick={() => onOpen(s?.seen ?? null)}
            aria-label={s ? `Dart ${k + 1}: ${s.score.label}${asks ? ", unsicher" : ""}${s.seen ? ", antippen zum Korrigieren" : ""}` : way ? `Dart ${k + 1}, Vorschlag ${way}` : `Dart ${k + 1} hinzufügen`}
            className={`cam-dart ${s ? `is-hit up ${asks ? "is-unsure" : ""}` : `${way ? "is-plan" : ""} ${next}`}`}
          >
            <i>{k + 1}</i>
            <span>{s ? `${s.score.label}${asks ? "?" : ""}` : (way ?? <DartIcon />)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Setting the board up by hand (menu "Kamera einrichten"), like in the station. */
function FullSetup({ count: { state } }: { count: CameraCount }) {
  return (
    <div className="cam-setup fixed inset-0 z-40 overflow-y-auto bg-background text-foreground" role="dialog" aria-label="Kamera einrichten">
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3 p-4" style={{ paddingTop: "max(env(safe-area-inset-top), 14px)", paddingBottom: "max(env(safe-area-inset-bottom), 24px)" }}>
        <div className="flex items-center justify-between">
          <h2 className="text-[22px] font-extrabold">Kamera einrichten</h2>
          <button onClick={() => (state.cal ? detector().cancelSetup() : detector().openAutoSetup(false))} className="min-h-[44px] pl-4 text-[17px] font-semibold text-accent">
            Schließen
          </button>
        </div>
        {state.phase === "auto" && <LivePicture state={state} videoClass="block max-h-[45dvh] w-full object-contain" />}
        <CameraSetup state={state} />
      </div>
    </div>
  );
}
