"use client";

import { statsOf } from "@/game/replay";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import { newId, type Game, type Season, type Tournament } from "@/data/types";
import { addStats, average, checkoutRate, emptyStats, fmtAvg, fmtPct, type PlayerStats } from "@/game/stats";
import { DEFAULT_SETTINGS } from "@/game/x01";
import { isX01, createTournament } from "@/logic/evening";
import { usePlayers } from "@/logic/useEvening";
import { inSeason, seasonTable, type EveningResult } from "@/tournament/season";
import { DEFAULT_POINTS, placements, type PointsRule, type Result } from "@/tournament/tournament";
import { Badge, Button, Card, Divider, Row, SectionTitle, Segmented } from "@/ui/bits";
import { Field, GameForm, type GameSetup } from "@/ui/SettingsForm";
import { Duels } from "@/ui/Duels";
import { EloTable } from "@/ui/EloTable";
import { chooseEvening } from "@/lib/viewPrefs";
import { PageHeader, Shell } from "@/ui/Shell";

const SEASON_EVENINGS = 10;

export default function RanglistePage() {
  return (
    <Suspense>
      <Rangliste />
    </Suspense>
  );
}

function Rangliste() {
  const { store, online, isAdmin } = useApp();
  // Seasons are run by the admins; everyone else only looks.
  const manage = !online || isAdmin;
  const params = useSearchParams();
  const seasons = useColl("seasons");
  const tournaments = useColl("tournaments");
  const games = useColl("games");
  const players = usePlayers();
  const [tab, setTab] = useState<"table" | "stats" | "duels" | "elo">(params.get("tab") === "duelle" ? "duels" : params.get("tab") === "elo" ? "elo" : "table");
  const sortedSeasons = useMemo(() => [...(seasons ?? [])].sort((a, b) => b.createdAt - a.createdAt), [seasons]);
  const [picked, setPicked] = useState<string | null>(null);
  const season = sortedSeasons.find((s) => s.id === picked) ?? sortedSeasons[0] ?? null;

  const data = useMemo(() => (season && tournaments && games ? seasonData(season, tournaments, games) : null), [season, tournaments, games]);

  const startSeason = async () => {
    const n = (seasons?.length ?? 0) + 1;
    for (const s of seasons ?? []) if (!s.closed) await store.put("seasons", { ...s, closed: true });
    const s: Season = { id: newId(), name: `Saison ${n}`, evenings: SEASON_EVENINGS, createdAt: Date.now(), updatedAt: Date.now() };
    await store.put("seasons", s);
    setPicked(s.id);
  };

  if (seasons === undefined) return <Shell><PageHeader title="Rangliste" /></Shell>;

  return (
    <Shell>
      <PageHeader title="Rangliste" sub={season ? `${season.name} · ${data?.played ?? 0} von ${season.evenings} Abenden` : undefined} />
      <div className="page safe-x mx-auto flex w-full max-w-[900px] flex-col gap-3 pb-8">
        <Segmented
          label="Ansicht"
          value={tab}
          onChange={setTab}
          options={[
            { value: "table", label: "Tabelle" },
            { value: "stats", label: "Statistik" },
            { value: "duels", label: "Duelle" },
            { value: "elo", label: "Elo" },
          ]}
        />
        {tab === "duels" ? (
          <Duels games={games ?? []} players={players} />
        ) : tab === "elo" ? (
          <EloTable games={games ?? []} tournaments={tournaments ?? []} players={players} />
        ) : !season ? (
          <Card className="flex flex-col gap-3 p-5">
            <p>
              Noch keine Saison. Eine Saison hat {SEASON_EVENINGS} Turnierabende. Pro Abend gibt es Punkte: Sieg 5, Finale 3, Halbfinale 2. Danach spielen die besten vier die Play-offs.
            </p>
            {manage ? <Button onClick={startSeason}>Saison starten</Button> : <p className="text-[14px] text-mut">Ein Admin startet die Saison.</p>}
          </Card>
        ) : (
          <>
            {sortedSeasons.length > 1 && (
              <select value={season.id} onChange={(e) => setPicked(e.target.value)} aria-label="Saison" className="min-h-[44px] rounded-lg bg-card px-3 text-[16px]">
                {sortedSeasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.closed ? " (beendet)" : ""}
                  </option>
                ))}
              </select>
            )}
            {data && tab === "table" && <Table season={season} data={data} players={players} onNewSeason={startSeason} manage={manage} />}
            {data && tab === "stats" && <Stats data={data} players={players} />}
          </>
        )}
      </div>
    </Shell>
  );
}

type SeasonData = {
  evenings: Tournament[];
  playoff: Tournament | null;
  played: number;
  table: ReturnType<typeof seasonTable>;
  stats: Map<string, PlayerStats>;
  champion: string | null;
};

function resultsOf(t: Tournament, games: Game[]): Record<string, Result> {
  const r: Record<string, Result> = {};
  for (const g of games) if (g.tournamentId === t.id && g.slotId && g.result) r[g.slotId] = g.result;
  return r;
}

function seasonData(season: Season, tournaments: Tournament[], games: Game[]): SeasonData {
  const mine = tournaments.filter((t) => inSeason(t, season.id)).sort((a, b) => a.createdAt - b.createdAt);
  const evenings = mine.filter((t) => !t.playoff);
  const playoff = mine.find((t) => t.playoff) ?? null;
  const evResults: EveningResult[] = evenings.map((t) => ({ structure: t.structure, results: resultsOf(t, games) }));
  const played = evResults.filter((e) => placements(e.structure, e.results) !== null).length;
  const table = seasonTable(evResults, [], season.points);
  const stats = new Map<string, PlayerStats>();
  const ids = new Set(mine.map((t) => t.id));
  for (const g of games) {
    if (!g.tournamentId || !ids.has(g.tournamentId) || g.turns.length === 0 || !isX01(g)) continue;
    const per = statsOf(g);
    g.players.forEach((p, i) => stats.set(p, addStats(stats.get(p) ?? emptyStats(), per[i])));
  }
  let champion: string | null = null;
  if (playoff) {
    const pl = placements(playoff.structure, resultsOf(playoff, games));
    champion = pl ? ([...pl].find(([, p]) => p === 1)?.[0] ?? null) : null;
  }
  return { evenings, playoff, played, table, stats, champion };
}

function Table({ season, data, players, onNewSeason, manage }: { season: Season; data: SeasonData; players: ReturnType<typeof usePlayers>; onNewSeason: () => void; manage: boolean }) {
  const { store, meId } = useApp();
  const router = useRouter();
  const name = (id: string) => players.get(id)?.name ?? "?";
  const size = season.playoffs ?? 4;
  const canPlayoff = size >= 2 && !data.playoff && data.table.length >= size && data.played > 0;
  const regularDone = data.played >= season.evenings;
  const pts = season.points ?? DEFAULT_POINTS;
  const [editing, setEditing] = useState(false);
  /** An evening of this season is still being played: its points would come too late for the play-offs. */
  const open = data.evenings.find((t) => t.status === "running");
  const [setup, setSetup] = useState<GameSetup | null>(null);
  const [boards, setBoards] = useState(2);

  const startPlayoffs = async (game: GameSetup) => {
    const top = data.table.slice(0, size).map((r) => r.player);
    const t = await createTournament(store, {
      name: `Play-offs ${season.name}`,
      seasonId: season.id,
      playoff: true,
      format: "ko",
      players: top,
      seeded: true,
      settings: game.settings,
      mode: game.mode,
      modeOpts: game.modeOpts,
      boards,
      createdBy: meId,
    });
    chooseEvening(t.id);
    router.push("/");
  };

  return (
    <div className="contents wide:grid wide:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] wide:items-start wide:gap-4">
      <div className="contents wide:flex wide:flex-col wide:gap-4">
      {data.champion && (
        <Card className="pop flex items-center gap-4 p-4">
          <Badge player={players.get(data.champion)} size={52} />
          <div>
            <div className="text-[13px] font-semibold uppercase tracking-wide text-mut">Saisonsieger</div>
            <div className="text-[24px] font-bold">{name(data.champion)}</div>
          </div>
        </Card>
      )}
      {data.table.length === 0 ? (
        <Card className="p-5 text-mut">Noch kein Abend gespielt. Lege unter „Turnier“ einen Abend an, der für die Rangliste zählt.</Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="num w-full text-[15px]">
            <thead>
              <tr className="text-[12px] text-mut">
                <th className="py-2 pl-4 text-left font-semibold">#</th>
                <th className="py-2 text-left font-semibold">Spieler</th>
                <th className="py-2 text-right font-semibold">Abende</th>
                <th className="py-2 text-right font-semibold">Siege</th>
                <th className="py-2 text-right font-semibold">Legs ±</th>
                <th className="py-2 pr-4 text-right font-semibold">Pkt</th>
              </tr>
            </thead>
            <tbody>
              {data.table.map((r, i) => {
                const diff = r.legsFor - r.legsAgainst;
                return (
                  <tr key={r.player} className={`border-t border-line ${size >= 2 && i === size - 1 ? "border-b-2 border-dashed border-b-link" : ""}`}>
                    <td className={`py-2.5 pl-4 font-bold ${i < size ? "text-link" : "text-mut"}`}>{i + 1}</td>
                    <td className="py-2.5">
                      <span className="flex items-center gap-2 font-semibold">
                        <Badge player={players.get(r.player)} size={24} />
                        {name(r.player)}
                      </span>
                    </td>
                    <td className="py-2.5 text-right text-mut">{r.evenings}</td>
                    <td className="py-2.5 text-right text-mut">{r.wins}</td>
                    <td className="py-2.5 text-right text-mut">{diff > 0 ? `+${diff}` : diff}</td>
                    <td className="py-2.5 pr-4 text-right font-bold">{r.points}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      </div>
      <div className="contents wide:flex wide:flex-col wide:gap-3">
      <p className="px-1 text-[13px] text-mut wide:order-1">
        {size >= 2 ? `Über der Linie: Play-offs der besten ${size}. ` : "Keine Play-offs: Wer am Ende vorne liegt, gewinnt die Saison. "}
        Pro Abend: Sieg {pts.win}, Finale {pts.final}, Halbfinale {pts.semi} Punkte. Bei Gleichstand zählt die Leg-Differenz.
      </p>
      {manage && !season.closed && (editing ? <SeasonSettings season={season} onDone={() => setEditing(false)} /> : (
        <Button kind="plain" onClick={() => setEditing(true)}>
          Saison-Einstellungen
        </Button>
      ))}

      {manage && canPlayoff && !season.closed && (
        <Card className="flex flex-col gap-2 p-4">
          <div className="font-semibold">Play-offs</div>
          <p className="text-[14px] text-mut">{regularDone ? "Alle Abende sind gespielt." : `Erst ${data.played} von ${season.evenings} Abenden gespielt. Ihr könnt trotzdem schon starten.`}</p>
          {open ? (
            <p className="text-[14px] font-semibold">„{open.name}“ läuft noch. Spielt den Abend erst zu Ende oder brecht ihn ab.</p>
          ) : setup ? (
            <>
              <GameForm value={setup} onChange={setSetup} />
              {size > 2 && (
                <Field label="Scheiben">
                  <Segmented label="Scheiben" value={String(boards)} onChange={(v) => setBoards(Number(v))} options={["1", "2", "3"].map((v) => ({ value: v, label: v }))} />
                </Field>
              )}
              <p className="text-[13px] text-mut">Mit dem Start steht die Tabelle fest.</p>
              <div className="grid grid-cols-2 gap-2">
                <Button kind="plain" onClick={() => setSetup(null)}>
                  Abbrechen
                </Button>
                <Button onClick={() => void startPlayoffs(setup)}>Jetzt starten</Button>
              </div>
            </>
          ) : (
            <Button onClick={() => setSetup({ mode: "x01", modeOpts: {}, settings: data.evenings.findLast((t) => isX01(t))?.settings ?? DEFAULT_SETTINGS })} kind={regularDone ? "primary" : "plain"}>
              Play-offs einstellen und starten
            </Button>
          )}
        </Card>
      )}
      {data.playoff && (
        <Card>
          <Row href={`/turnier/?id=${data.playoff.id}`}>
            <span className="flex-1">Play-offs ansehen</span>
            <span className="text-mut">›</span>
          </Row>
        </Card>
      )}
      {manage && data.champion && !season.closed && (
        <Button kind="plain" onClick={onNewSeason}>
          Neue Saison starten
        </Button>
      )}

      {data.evenings.length > 0 && (
        <>
          <div className="wide:-order-1 wide:-mb-3 wide:-mt-4">
            <SectionTitle>Abende</SectionTitle>
          </div>
          <Card className="wide:-order-1">
            {[...data.evenings].reverse().map((t, i) => (
              <div key={t.id}>
                {i > 0 && <Divider />}
                <Row href={`/turnier/?id=${t.id}`}>
                  <span className="flex-1">{t.name}</span>
                  <span className="text-[13px] text-mut">{new Date(t.createdAt).toLocaleDateString("de-DE")}</span>
                  <span className="text-mut">›</span>
                </Row>
              </div>
            ))}
          </Card>
        </>
      )}
      </div>
    </div>
  );
}

function Stats({ data, players }: { data: SeasonData; players: ReturnType<typeof usePlayers> }) {
  const rows = [...data.stats].filter(([, s]) => s.darts > 0);
  if (rows.length === 0) return <Card className="p-5 text-mut">Noch keine Würfe in dieser Saison.</Card>;
  const name = (id: string) => players.get(id)?.name ?? "?";
  const best = (f: (s: PlayerStats) => number, fmt: (x: number) => string) => {
    const [id, s] = rows.reduce((a, b) => (f(b[1]) > f(a[1]) ? b : a));
    return { who: name(id), value: f(s) > 0 ? fmt(f(s)) : "–" };
  };
  const tiles = [
    { label: "Bester Average", ...best(average, fmtAvg) },
    { label: "Meiste 180er", ...best((s) => s.t180, String) },
    { label: "Höchstes Finish", ...best((s) => s.highestFinish, String) },
    { label: "Checkout-Quote", ...best(checkoutRate, fmtPct) },
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((t) => (
          <Card key={t.label} className="p-3">
            <div className="text-[13px] text-mut">{t.label}</div>
            <div className="num text-[26px] font-bold leading-tight">{t.value}</div>
            <div className="text-[14px]">{t.who}</div>
          </Card>
        ))}
      </div>
      <Card className="overflow-x-auto">
        <table className="num w-full text-[14px] sm:text-[15px]">
          <thead>
            <tr className="text-[12px] text-mut [&>th+th]:pl-2">
              <th className="py-2 pl-3 text-left font-semibold">Spieler</th>
              <th className="py-2 text-right font-semibold">Ø</th>
              <th className="py-2 text-right font-semibold">180</th>
              <th className="py-2 text-right font-semibold">140+</th>
              <th className="py-2 text-right font-semibold">Finish</th>
              <th className="py-2 pr-3 text-right font-semibold">Quote</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .sort((a, b) => average(b[1]) - average(a[1]))
              .map(([id, s]) => (
                <tr key={id} className="border-t border-line">
                  <td className="w-full max-w-0 truncate py-2.5 pl-3 font-semibold">{name(id)}</td>
                  <td className="py-2.5 pl-2 text-right font-bold">{fmtAvg(average(s))}</td>
                  <td className="py-2.5 pl-2 text-right">{s.t180}</td>
                  <td className="py-2.5 pl-2 text-right">{s.t140}</td>
                  <td className="py-2.5 pl-2 text-right">{s.highestFinish || "–"}</td>
                  <td className="whitespace-nowrap py-2.5 pl-2 pr-3 text-right">{fmtPct(checkoutRate(s))}</td>
                </tr>
              ))}
          </tbody>
        </table>
        <p className="border-t border-line px-3 py-2 text-[12px] leading-snug text-mut">Ø = Punkte pro 3 Darts. Quote = getroffene Checkouts von allen Versuchen.</p>
      </Card>
    </>
  );
}

function SeasonSettings({ season, onDone }: { season: Season; onDone: () => void }) {
  const { store } = useApp();
  const [name, setName] = useState(season.name);
  const [evenings, setEvenings] = useState(season.evenings);
  const [pts, setPts] = useState<PointsRule>(season.points ?? DEFAULT_POINTS);
  const [playoffs, setPlayoffs] = useState(season.playoffs ?? 4);
  const num = (v: number, set: (n: number) => void, label: string, max = 20) => (
    <label className="flex items-center justify-between gap-3 text-[15px]">
      <span>{label}</span>
      <input type="number" inputMode="numeric" min={0} max={max} value={v} onChange={(e) => set(Math.max(0, Math.min(max, Number(e.target.value) || 0)))} className="num min-h-[40px] w-20 rounded-md bg-fill px-3 text-right text-[16px]" />
    </label>
  );
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="text-[12px] font-bold uppercase tracking-[.08em] text-mut">Saison-Einstellungen</div>
      <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name der Saison" maxLength={30} className="min-h-[44px] rounded-lg bg-fill px-4 text-[16px]" />
      {num(evenings, setEvenings, "Abende in der Saison", 52)}
      {num(pts.win, (n) => setPts({ ...pts, win: n }), "Punkte für den Sieg")}
      {num(pts.final, (n) => setPts({ ...pts, final: n }), "Punkte für das Finale")}
      {num(pts.semi, (n) => setPts({ ...pts, semi: n }), "Punkte für das Halbfinale")}
      <Field label="Play-offs am Ende">
        <Segmented label="Play-offs" value={String(playoffs)} onChange={(v) => setPlayoffs(Number(v))} options={[{ value: "0", label: "Keine" }, { value: "2", label: "Top 2" }, { value: "4", label: "Top 4" }, { value: "8", label: "Top 8" }]} />
      </Field>
      <Button
        onClick={async () => {
          await store.put("seasons", { ...season, name: name.trim() || season.name, evenings: Math.max(1, evenings), points: pts, playoffs, updatedAt: Date.now() });
          onDone();
        }}
      >
        Speichern
      </Button>
    </Card>
  );
}
