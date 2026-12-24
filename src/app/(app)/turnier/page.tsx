"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useDoc, useColl } from "@/data/hooks";
import type { Game, Player, Tournament } from "@/data/types";
import { describeGame, eveningView, stagesOf, type EveningView } from "@/logic/evening";
import { useEvening, usePlayers } from "@/logic/useEvening";
import { seasonSettled } from "@/tournament/season";
import { describePlan, placeLabel } from "@/tournament/plan";
import { DEFAULT_POINTS, drawnOrder, groupTable, roundName, seasonPoints, type PointsRule, type ResolvedMatch, type Source } from "@/tournament/tournament";
import { Badge, Button, Card, Divider, LiveTag, Row, SectionTitle, Segmented } from "@/ui/bits";
import { CancelTournament, useMayManage } from "@/ui/CancelTournament";
import { chooseEvening } from "@/lib/viewPrefs";
import { formatName } from "@/ui/labels";
import { PageHeader, Shell } from "@/ui/Shell";

export default function TurnierPage() {
  return (
    <Suspense>
      <TurnierInner />
    </Suspense>
  );
}

function TurnierInner() {
  const id = useSearchParams().get("id");
  return id ? <Detail id={id} /> : <List />;
}

function List() {
  const tournaments = useColl("tournaments");
  // One list for all rows: a live connection per tournament would be slow.
  const games = useColl("games");
  const players = usePlayers();
  const sorted = useMemo(() => [...(tournaments ?? [])].sort((a, b) => b.createdAt - a.createdAt), [tournaments]);
  return (
    <Shell>
      <PageHeader title="Turniere" right={<Button kind="dark" href="/turnier/neu/" className="!min-h-[40px] !px-4 !text-[15px] uppercase">Neu</Button>} />
      <div className="page safe-x mx-auto flex w-full max-w-[900px] flex-col pb-8">
        {tournaments !== undefined && sorted.length === 0 && (
          <Card className="flex flex-col gap-3 p-5">
            <p>Noch kein Turnier. Lege das erste an, die Spiele werden dann automatisch auf eure Scheiben verteilt.</p>
            <Button href="/turnier/neu/">Turnier erstellen</Button>
          </Card>
        )}
        {sorted.length > 0 && (
          <Card className="wide:grid wide:grid-cols-2 wide:gap-4 wide:!bg-transparent">
            {sorted.map((t, i) => (
              <div key={t.id} className="wide:rounded-[10px] wide:bg-card">
                {i > 0 && <div className="wide:hidden"><Divider /></div>}
                <Row href={`/turnier/?id=${t.id}`} className="wide:min-h-[76px]">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{t.name}</div>
                    <div className="text-[13px] text-mut">
                      {new Date(t.createdAt).toLocaleDateString("de-DE")} · {formatName(t)} · {t.structure.players.length} Spieler
                    </div>
                  </div>
                  {t.status === "running" ? <LiveTag /> : t.status === "cancelled" ? <span className="text-[13px] font-semibold text-mut">Abgebrochen</span> : <Winner t={t} games={games} players={players} />}
                  <span className="text-mut">›</span>
                </Row>
              </div>
            ))}
          </Card>
        )}
      </div>
    </Shell>
  );
}

function Winner({ t, games, players }: { t: Tournament; games: Game[] | undefined; players: Map<string, Player> }) {
  const w = useMemo(() => {
    const places = games && eveningView(t, games).placements;
    return places ? [...places].find(([, p]) => p === 1)?.[0] : null;
  }, [t, games]);
  return w ? (
    <span className="flex items-center gap-2.5">
      <span className="hidden text-right wide:block">
        <span className="block text-[11px] font-bold uppercase tracking-[.08em] text-mut">Sieger</span>
        <span className="block text-[15px] font-bold leading-tight">{players.get(w)?.name}</span>
      </span>
      <Badge player={players.get(w)} size={28} />
    </span>
  ) : null;
}

function Detail({ id }: { id: string }) {
  const router = useRouter();
  const { store } = useApp();
  const t = useDoc("tournaments", id);
  const seasons = useColl("seasons");
  const tournaments = useColl("tournaments");
  const season = t?.seasonId ? (seasons ?? []).find((s) => s.id === t.seasonId) : undefined;
  // The season is over (or in its play-offs): an evening can no longer be added to its table.
  const settled = !!t && !!season && seasonSettled(season, tournaments ?? [], t.id);
  const players = usePlayers();
  const { view: all } = useEvening(t);
  const cancelled = t?.status === "cancelled";
  // Nothing is live in a cancelled tournament, even if a match was still open.
  const view = useMemo(() => (all && cancelled ? { ...all, games: new Map([...all.games].filter(([, g]) => g.result)) } : all), [all, cancelled]);
  const manage = useMayManage(t);
  const hasGroups = t?.format !== "ko";
  const hasKo = t?.format !== "round_robin";
  const [tab, setTab] = useState<"groups" | "ko" | "result">("groups");

  if (t === undefined || (t && !view)) return <Shell><div className="late p-6 text-mut">Lädt …</div></Shell>;
  if (!t || !view) return <Shell><PageHeader title="Turnier" /><div className="safe-x text-mut">Nicht gefunden.</div></Shell>;

  const options = [
    ...(hasGroups ? [{ value: "groups" as const, label: t.format === "round_robin" ? "Tabelle" : "Gruppen" }] : []),
    ...(hasKo ? [{ value: "ko" as const, label: "Turnierbaum" }] : []),
    ...(view.placements ? [{ value: "result" as const, label: "Ergebnis" }] : []),
  ];
  const current = options.some((o) => o.value === tab) ? tab : options[0].value;

  return (
    <Shell>
      <PageHeader title={t.name} sub={`${formatName(t)} · ${t.structure.players.length} Spieler · ${t.boards} ${t.boards === 1 ? "Scheibe" : "Scheiben"}`} />
      <div className="page safe-x mx-auto flex w-full max-w-[1100px] flex-col gap-3 pb-8">
        <div className="text-[14px] text-mut">
          {describeGame(t)}
          {t.stageLength &&
            ` · ${stagesOf(t.structure)
              .map((st) => {
                const l = t.stageLength![st.key];
                return l ? `${st.label} ${l.setsToWin > 0 ? `Bo${l.setsToWin * 2 - 1} Sets` : `Bo${l.legsToWin * 2 - 1}`}` : null;
              })
              .filter(Boolean)
              .join(" · ")}`}
        </div>
        {t.plan && (
          <details className="group rounded-[10px] bg-card px-4">
            <summary className="flex min-h-[44px] cursor-pointer items-center justify-between text-[15px] font-semibold">
              So wird gespielt
              <span aria-hidden="true" className="text-mut transition group-open:rotate-90">›</span>
            </summary>
            <ul className="flex list-disc flex-col gap-1 pb-3 pl-5 text-[14px] leading-snug text-mut">
              {describePlan(t.plan, t.structure).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </details>
        )}
        {cancelled && (
          <Card className="flex flex-col gap-3 p-4 wide:flex-row wide:items-center wide:justify-between">
            <div>
              <div className="text-[17px] font-bold">Abgebrochen</div>
              <p className="text-[14px] text-mut">
                Zählt nicht für Rangliste und Elo.
                {settled && !t.excluded && ` ${season?.closed ? `${season.name} ist beendet` : "Die Play-offs haben begonnen"}: Auch wenn ihr weiterspielt, ändert sich die Tabelle nicht mehr.`}
              </p>
            </div>
            {manage && <Button onClick={() => void store.put("tournaments", { ...t, status: "running", ...(settled ? { excluded: true } : {}) }).catch(() => {})}>Turnier fortsetzen</Button>}
          </Card>
        )}
        {/* In landscape: view switch and the ranking tick box in one line. */}
        <div className="contents wide:grid wide:grid-cols-2 wide:items-stretch wide:gap-4">
          {season && !t.playoff && !cancelled && manage && (
            <label className="flex min-h-[48px] items-center justify-between gap-3 rounded-[10px] bg-card px-4 text-[16px] wide:order-1">
              <span>
                Zählt für die Rangliste
                <span className="block text-[13px] text-mut">{!settled ? season.name : season.closed ? `${season.name} ist beendet, die Tabelle steht fest.` : "Die Play-offs haben begonnen, die Tabelle steht fest."}</span>
              </span>
              <input type="checkbox" checked={!t.excluded} disabled={settled} onChange={(e) => void store.put("tournaments", { ...t, excluded: !e.target.checked, updatedAt: Date.now() })} className="h-6 w-6 accent-[var(--a-link)] disabled:opacity-40" />
            </label>
          )}
          {options.length > 1 && <Segmented label="Ansicht" value={current} options={options} onChange={setTab} />}
        </div>
        {current === "groups" && <Groups t={t} view={view} players={players} />}
        {current === "ko" && <Bracket t={t} view={view} players={players} />}
        {current === "result" && <Placements view={view} players={players} rule={!season || t.excluded || t.playoff || cancelled ? null : (season.points ?? DEFAULT_POINTS)} />}
        {t.status === "running" && (
          <Button
            kind="plain"
            onClick={() => {
              chooseEvening(t.id);
              router.push("/");
            }}
          >
            Zur Übersicht vom Abend
          </Button>
        )}
        <CancelTournament t={t} />
      </div>
    </Shell>
  );
}

function Groups({ t, view, players }: { t: Tournament; view: EveningView; players: Map<string, Player> }) {
  // The last place that still goes through (not every bracket is full: some start with a bye).
  const ranks = (stage: "ko" | "playin") => t.structure.matches.filter((m) => m.stage === stage).flatMap((m) => [m.a, m.b]).map((s) => (s.kind === "group" ? s.rank : 0));
  const advance = Math.max(0, ...ranks("ko"));
  // Places that still have to win a decision match.
  const decide = new Set(ranks("playin").filter((r) => r > 0));
  return (
    <div className="grid gap-3 md:grid-cols-2 wide:gap-4">
      {Object.keys(t.structure.groups).map((g) => {
        const rows = groupTable(t.structure, view.results, g);
        const matches = view.matches.filter((m) => m.stage === "group" && m.group === g);
        const drawn = drawnOrder(t.structure, view.results, g);
        return (
          <div key={g} className="flex flex-col">
            {t.format === "groups_ko" && <SectionTitle>{Object.keys(t.structure.groups).length === 1 ? "Gruppenphase" : `Gruppe ${g}`}</SectionTitle>}
            <Card className="overflow-hidden">
              <table className="num w-full text-[15px]">
                <thead>
                  <tr className="text-[12px] text-mut">
                    <th className="py-2 pl-4 text-left font-semibold">#</th>
                    <th className="py-2 text-left font-semibold">Spieler</th>
                    <th className="py-2 text-right font-semibold">Sp.</th>
                    <th className="py-2 text-right font-semibold">Legs</th>
                    <th className="py-2 pr-4 text-right font-semibold">Pkt</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.player} className={`border-t border-line ${advance && i === advance - 1 ? "border-b-2 border-b-link" : ""}`}>
                      <td className="py-2 pl-4 text-mut">{i + 1}</td>
                      <td className="py-2 font-semibold">
                        {players.get(r.player)?.name ?? "?"}
                        {decide.has(i + 1) && <span className="ml-1.5 text-[12px] font-semibold text-mut">Entscheidungsspiel</span>}
                      </td>
                      <td className="py-2 text-right">{r.played}</td>
                      <td className="py-2 text-right text-mut">
                        {r.legsFor}:{r.legsAgainst}
                      </td>
                      <td className="py-2 pr-4 text-right font-bold">{r.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {drawn.map((ids) => (
                <p key={ids[0]} className="border-t border-line px-4 py-2 text-[13px] leading-snug text-mut">
                  {new Intl.ListFormat("de-DE").format(ids.map((id) => players.get(id)?.name ?? "?"))} sind völlig gleich: Punkte, Legs und direkte Duelle. Hier zählt die Reihenfolge der Auslosung beim Start.
                </p>
              ))}
            </Card>
            <Card className="mt-2">
              {matches.map((m, i) => (
                <div key={m.id}>
                  {i > 0 && <Divider />}
                  <MatchLine m={m} view={view} players={players} />
                </div>
              ))}
            </Card>
          </div>
        );
      })}
    </div>
  );
}

function MatchLine({ m, view, players }: { m: ResolvedMatch; view: EveningView; players: Map<string, Player> }) {
  const one = useOneGroup(view);
  const name = (id: string | null, src: Source) => (id ? (players.get(id)?.name ?? "?") : openLabel(src, one));
  const live = view.games.get(m.id);
  const isLive = live && !live.result;
  return (
    <Row href={live ? `/spiel/?id=${encodeURIComponent(live.id)}` : undefined} className="!min-h-[44px] !text-[15px]">
      <span className={`flex-1 text-right ${m.result?.winner === m.playerA ? "font-bold" : m.result ? "text-mut" : ""}`}>{name(m.playerA, m.a)}</span>
      <span className="num w-14 text-center font-bold">{m.result ? `${m.result.legsA}:${m.result.legsB}` : isLive ? <LiveTag /> : "–"}</span>
      <span className={`flex-1 ${m.result?.winner === m.playerB ? "font-bold" : m.result ? "text-mut" : ""}`}>{name(m.playerB, m.b)}</span>
    </Row>
  );
}

/** Is there only one group? Then "Platz 8" is clear without its name. */
function useOneGroup(view: EveningView): boolean {
  return useMemo(() => new Set(view.matches.map((m) => m.group).filter(Boolean)).size === 1, [view]);
}

/** Who will come here, as long as nobody is known: "Platz 8", "1. Gruppe A", otherwise "offen". */
function openLabel(src: Source, oneGroup: boolean): string {
  if (src.kind === "winner" && src.match.startsWith("pi-")) return "Sieger Entscheidungsspiel";
  return placeLabel(src, oneGroup) || "offen";
}

/** Matches beside the tree: decision matches before it, the match for 3rd place after it. */
function SideMatches({ title, stage, view, players }: { title: string; stage: "playin" | "third"; view: EveningView; players: Map<string, Player> }) {
  const matches = view.matches.filter((m) => m.stage === stage);
  if (matches.length === 0) return null;
  return (
    <div>
      <SectionTitle>{title}</SectionTitle>
      <Card>
        {matches.map((m, i) => (
          <div key={m.id}>
            {i > 0 && <Divider />}
            <MatchLine m={m} view={view} players={players} />
          </div>
        ))}
      </Card>
    </div>
  );
}

/** KO bracket: one column per round (side by side when there is room, otherwise one round at a time). */
function Bracket({ t, view, players }: { t: Tournament; view: EveningView; players: Map<string, Player> }) {
  const rounds = Array.from({ length: t.structure.koRounds }, (_, r) => view.matches.filter((m) => m.stage === "ko" && m.round === r).sort((a, b) => a.order - b.order));
  const open = rounds.findIndex((r) => r.some((m) => !m.result));
  // The round being played now; everything played: the final.
  const [round, setRound] = useState(open < 0 ? rounds.length - 1 : open);
  return (
    <>
      <SideMatches title="Entscheidung vor der K.-o.-Runde" stage="playin" view={view} players={players} />
      <div className="bracket-tabs">
        <Segmented label="Runde" value={String(round)} options={rounds.map((_, r) => ({ value: String(r), label: roundName(t.structure.koRounds - r) }))} onChange={(v) => setRound(Number(v))} />
      </div>
      <div className="bracket" style={{ ["--rounds" as string]: rounds.length }}>
        {rounds.map((ms, r) => (
          <div key={r} className={`bracket-col ${r === round ? "is-current" : ""}`}>
            <div className="bracket-head text-[12px] font-semibold uppercase tracking-wide text-mut">{roundName(t.structure.koRounds - r)}</div>
            <div className="bracket-list">
              {ms.map((m) => (
                <div key={m.id} className="bracket-slot">
                  <BracketMatch m={m} view={view} players={players} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <SideMatches title="Spiel um Platz 3" stage="third" view={view} players={players} />
    </>
  );
}

function BracketMatch({ m, view, players }: { m: ResolvedMatch; view: EveningView; players: Map<string, Player> }) {
  const live = view.games.get(m.id);
  const isLive = !!live && !live.result;
  const board = isLive ? live.board : null;
  const one = useOneGroup(view);
  const line = (pid: string | null, legs: number | undefined, src: Source) => {
    const won = m.result && m.result.winner === pid;
    const lost = m.result && pid && m.result.winner !== pid;
    return (
      <div className={`bracket-line flex min-h-[40px] items-center gap-2 px-3 ${lost ? "text-mut" : ""}`}>
        {pid && <Badge player={players.get(pid)} size={22} />}
        <span className={`flex-1 truncate text-[15px] ${won ? "font-bold" : ""}`}>{pid ? (players.get(pid)?.name ?? "?") : src.kind === "bye" ? "Freilos" : openLabel(src, one)}</span>
        <span className={`num text-[15px] ${won ? "font-bold text-link" : ""}`}>{m.result && !m.result.walkover ? legs : ""}</span>
      </div>
    );
  };
  const body = (
    <>
      {isLive && <div className="px-3 pt-1.5 text-[11px] font-bold uppercase text-live">Live · Scheibe {board}</div>}
      {line(m.playerA, m.result?.legsA, m.a)}
      <div className="mx-3 h-px bg-line" />
      {line(m.playerB, m.result?.legsB, m.b)}
    </>
  );
  const cls = `block rounded-lg bg-card ${isLive ? "ring-2 ring-live" : ""}`;
  return live ? (
    <Link href={`/spiel/?id=${encodeURIComponent(live.id)}`} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Placements({ view, players, rule }: { view: EveningView; players: Map<string, Player>; rule: PointsRule | null }) {
  const rows = [...(view.placements ?? [])].sort((a, b) => a[1] - b[1]);
  const byes = view.matches.some((m) => m.result?.walkover);
  const first = rows[0]?.[0];
  return (
    <div className="contents wide:grid wide:grid-cols-2 wide:gap-4">
      {/* Winner plate beside the list, landscape only. */}
      <div className="plate grit hidden min-h-[220px] flex-col items-center justify-center gap-1 text-center wide:flex">
        <span className="streak w-[150px]" style={{ top: 10, left: -20, height: 18, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
        <span className="streak w-[140px]" style={{ bottom: 12, right: -24, height: 16, background: "linear-gradient(90deg,#7b4dff,#d63cf0)" }} />
        <Badge player={players.get(first)} size={76} />
        <span className="relative mt-3 text-[14px] font-extrabold tracking-[.1em] text-cy">TURNIERSIEGER</span>
        <span className="chalk chalkw relative text-[clamp(34px,4.6vw,64px)] font-extrabold leading-none">{players.get(first)?.name ?? "?"}</span>
      </div>
      <Card>
        {rows.map(([pid, place], i) => (
          <div key={pid}>
            {i > 0 && <Divider />}
            <Row>
              <span className="num w-6 font-bold text-mut">{place}.</span>
              <Badge player={players.get(pid)} />
              <span className="flex-1 font-semibold">{players.get(pid)?.name ?? "?"}</span>
              {rule && <span className="num text-[14px] text-mut">+{seasonPoints(place, rule)} Pkt</span>}
            </Row>
          </div>
        ))}
        {byes && <p className="border-t border-line px-4 py-2.5 text-[13px] leading-snug text-mut">Wer ein Freilos hatte, kam ohne Spiel eine Runde weiter. {rule ? "Punkte gibt es für den erreichten Platz." : "Gezählt wird der erreichte Platz."}</p>}
      </Card>
    </div>
  );
}
