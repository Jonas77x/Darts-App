"use client";

import { useEffect, useState } from "react";
import { previewOf, turnsNeeded, type PreviewMatch } from "@/tournament/preview";
import type { Structure } from "@/tournament/tournament";
import { Button } from "./bits";

/** Small round "i" that opens the expected tournament tree for the chosen players and mode. */
export function TournamentInfo({ structure, boards, balanced }: { structure: Structure | null; boards: number; /** Set by strength instead of drawn. */ balanced: boolean }) {
  const [open, setOpen] = useState(false);
  if (!structure) return null;
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex min-h-[32px] items-center gap-1.5 rounded-full pl-1 pr-2 text-[12px] font-bold normal-case tracking-normal text-link" aria-label="Voraussichtlichen Turnierbaum zeigen">
        <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full border-[1.5px] border-current font-serif text-[13px] font-black italic leading-none">i</span>
        Turnierbaum
      </button>
      {open && <PreviewSheet structure={structure} boards={boards} balanced={balanced} onClose={() => setOpen(false)} />}
    </>
  );
}

function PreviewSheet({ structure, boards, balanced, onClose }: { structure: Structure; boards: number; balanced: boolean; onClose: () => void }) {
  const p = previewOf(structure);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const rr = structure.format === "round_robin";
  const turns = turnsNeeded(structure, boards);
  const one = p.groups.length === 1;
  // Fewer matches than everyone against everyone.
  const partial = p.groups.some((g) => g.matches < (g.players * (g.players - 1)) / 2);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 text-left text-[15px] font-normal normal-case tracking-normal text-ink sm:items-center" role="dialog" aria-modal="true" aria-label="Voraussichtlicher Turnierbaum" onClick={onClose}>
      <div className="up flex max-h-[88dvh] w-full max-w-[760px] flex-col overflow-hidden rounded-t-2xl bg-app sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="plate grit relative shrink-0 px-5 pb-4 pt-5">
          <div className="text-[11px] font-extrabold tracking-[.1em] text-cy">VORSCHAU</div>
          <h2 className="chalk chalkw text-[26px] font-extrabold uppercase leading-tight">Turnierbaum</h2>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[13px] font-bold">
            <Chip>{structure.players.length} Spieler</Chip>
            <Chip>{p.matches} Matches</Chip>
            {p.rounds.length > 0 && <Chip>{p.rounds.length} K.-o.-Runden</Chip>}
            {p.byes > 0 && <Chip>{p.byes}× Freilos</Chip>}
            <Chip>
              {boards} {boards === 1 ? "Scheibe" : "Scheiben"} · {turns} {turns === 1 ? "Durchgang" : "Durchgänge"}
            </Chip>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-3">
          {p.groups.length > 0 && (
            <>
              <h3 className="px-1 pb-1.5 text-[12px] font-bold uppercase tracking-[.08em] text-mut">{rr && !partial ? "Jeder gegen Jeden" : "Gruppenphase"}</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
                {p.groups.map((g) => (
                  <div key={g.name} className="rounded-lg bg-card p-3">
                    <div className="text-[16px] font-extrabold">{one ? "Alle" : `Gruppe ${g.name}`}</div>
                    <div className="text-[13px] text-mut">
                      {g.players} Spieler · {g.matches} Spiele · {partial ? `${(g.matches * 2) / g.players} für jeden` : `${g.rounds} Runden`}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {Array.from({ length: g.players }, (_, i) => (
                        <span key={i} className="h-5 w-5 rounded-full bg-fill" />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {rr && <p className="px-1 pt-2 text-[13px] text-mut">Wer am Ende die meisten Siege hat, gewinnt. Bei gleich vielen zählt die Leg-Differenz.</p>}
              {!rr && p.rounds.length > 0 && <p className="px-1 pt-2 text-[13px] text-mut">Die Besten {one ? "" : "jeder Gruppe "}kommen in die K.-o.-Runde.</p>}
            </>
          )}
          {p.playIns.length > 0 && <Single title={p.playIns.length === 1 ? "Entscheidungsspiel" : "Entscheidungsspiele"} matches={p.playIns} />}
          {p.rounds.length > 0 && (
            <>
              <h3 className="px-1 pb-1.5 pt-3 text-[12px] font-bold uppercase tracking-[.08em] text-mut">K.-o.-Runde</h3>
              <div className="-mx-4 overflow-x-auto px-4 pb-2">
                <div className="flex gap-4" style={{ minHeight: Math.max(1, p.rounds[0].matches.length) * 66 }}>
                  {p.rounds.map((r, ri) => (
                    <div key={r.name} className="flex w-[156px] shrink-0 flex-col">
                      <div className="pb-1.5 text-center text-[12px] font-bold uppercase tracking-wide text-mut">{r.name}</div>
                      <div className="flex flex-1 flex-col">
                        {pairs(r.matches).map((pair, pi) => (
                          <div key={pi} className="relative flex flex-1 flex-col justify-around">
                            {pair.length === 2 && ri < p.rounds.length - 1 && <span className="absolute -right-2 bottom-1/4 top-1/4 w-px bg-mut/50" />}
                            {pair.map((m, mi) => (
                              <Box key={mi} m={m} left={ri > 0} right={ri < p.rounds.length - 1} />
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
          {p.third && <Single title="Spiel um Platz 3" matches={[p.third]} />}
          <p className="px-1 pt-3 text-[13px] text-mut">{balanced ? "Gesetzt wird nach Stärke. Die Namen stehen mit dem Start fest." : "Die Namen stehen erst beim Start fest: Die Auslosung ist zufällig."}</p>
        </div>
        <div className="border-t border-line px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3">
          <Button onClick={onClose} className="w-full">
            Schließen
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Matches outside the tree. */
function Single({ title, matches }: { title: string; matches: PreviewMatch[] }) {
  return (
    <>
      <h3 className="px-1 pb-1.5 pt-3 text-[12px] font-bold uppercase tracking-[.08em] text-mut">{title}</h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-x-4">
        {matches.map((m, i) => (
          <Box key={i} m={m} left={false} right={false} />
        ))}
      </div>
    </>
  );
}

function pairs<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += 2) out.push(list.slice(i, i + 2));
  return out;
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-md bg-white/10 px-2 py-1 text-white">{children}</span>;
}

function Box({ m, left, right }: { m: PreviewMatch; left: boolean; right: boolean }) {
  const line = (t: string) => <div className={`truncate px-2 text-[13px] leading-[26px] ${t === "Freilos" ? "italic text-mut" : t === "Spieler" ? "text-mut" : "font-semibold"}`}>{t}</div>;
  return (
    <div className={`relative my-[5px] rounded-md bg-card ${m.bye ? "opacity-60" : ""}`}>
      {left && <span className="absolute -left-2 top-1/2 h-px w-2 bg-mut/50" />}
      {right && <span className="absolute -right-2 top-1/2 h-px w-2 bg-mut/50" />}
      {m.no !== null && <span className="num absolute -top-[7px] right-1.5 rounded bg-acc px-1 text-[10px] font-extrabold leading-[14px] text-acc-ink">Spiel {m.no}</span>}
      {line(m.a)}
      <div className="mx-2 h-px bg-line" />
      {line(m.b)}
    </div>
  );
}
