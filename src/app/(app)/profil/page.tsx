"use client";

import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { Player } from "@/data/types";
import { usePlayers } from "@/logic/useEvening";
import { AccountSection, Invites, MembersAdmin, PlayerEditor } from "@/ui/Account";
import { Badge, Card, Divider, Row, SectionTitle } from "@/ui/bits";
import { Flag } from "@/ui/Flag";
import { PageHeader, Shell } from "@/ui/Shell";

export default function Profil() {
  const { online, meId, setMeId, session, isAdmin } = useApp();
  const [editMe, setEditMe] = useState(false);
  const list = useColl("players");
  const players = usePlayers();
  const me = meId ? players.get(meId) : undefined;
  return (
    <Shell>
      <PageHeader
        title="Profil"
        sub={online ? session?.user.email : "Nur auf diesem Gerät"}
        right={
          <Link href="/einstellungen/" aria-label="Einstellungen" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#111] text-acc">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <circle cx="12" cy="12" r="6.5" />
              <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
            </svg>
          </Link>
        }
      />
      <div className="page safe-x mx-auto flex w-full max-w-[700px] flex-col pb-10 wide:grid wide:grid-cols-2 wide:items-start wide:gap-x-4">
        <div className="contents wide:flex wide:min-w-0 wide:flex-col">
          {editMe && me ? (
            <Card>
              <PlayerEditor player={me} onDone={() => setEditMe(false)} />
            </Card>
          ) : (
            <Card className="flex items-center gap-4 p-4">
              <Badge player={me} size={56} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[22px] font-bold">{me?.name ?? (online ? "Lädt …" : "Wer bist du?")}</div>
                <div className="text-[14px] text-mut">{online ? "Dein Spieler" : "Spieler auf diesem Handy"}</div>
              </div>
              {me && (
                <button onClick={() => setEditMe(true)} className="min-h-[44px] px-2 text-[15px] font-semibold text-link">
                  Bearbeiten
                </button>
              )}
            </Card>
          )}
          {!online && list && list.length > 0 && (
            <div className="pt-2">
              <select value={meId ?? ""} onChange={(e) => setMeId(e.target.value || null)} aria-label="Ich bin" className="min-h-[44px] w-full rounded-lg bg-card px-3 text-[16px]">
                <option value="">Ich bin …</option>
                {[...list].sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <Card className="mt-3">
            <Row href="/einstellungen/">
              <span className="flex-1">
                Einstellungen
                <span className="block text-[13px] text-mut">Hell/Dunkel, Caller-Ansage, Mitteilungen, Einführung</span>
              </span>
              <span className="text-mut">›</span>
            </Row>
          </Card>

          {online && isAdmin && <Invites />}
          {online && isAdmin && <MembersAdmin />}
        </div>
        <div className="contents wide:flex wide:min-w-0 wide:flex-col wide:-mt-4">
          <SectionTitle>Spieler</SectionTitle>
          <PlayerList players={list ?? []} />

          {online && <AccountSection />}
          {!online && <p className="px-1 pt-4 text-center text-[13px] text-mut">Die Daten liegen nur auf diesem Handy, bis die Online-Konten eingerichtet sind.</p>}
        </div>
      </div>
    </Shell>
  );
}

function PlayerList({ players }: { players: Player[] }) {
  const { canEdit, meId, online } = useApp();
  const [edit, setEdit] = useState<string | null>(null);
  const sorted = [...players].sort((a, b) => a.name.localeCompare(b.name));
  if (sorted.length === 0) return <Card className="p-4 text-mut">Noch keine Spieler. Sie entstehen beim Anlegen eines Turniers oder Spiels.</Card>;
  return (
    <Card>
      {sorted.map((p, i) => {
        const editable = canEdit(p);
        return (
          <div key={p.id}>
            {i > 0 && <Divider />}
            {edit === p.id && editable ? (
              <PlayerEditor player={p} onDone={() => setEdit(null)} />
            ) : (
              <Row onClick={editable ? () => setEdit(p.id) : undefined}>
                <Badge player={p} />
                <span className="flex-1">{p.name}</span>
                <span className="rounded bg-plate px-1 py-0.5">
                  <Flag code={p.flag} showCode={false} />
                </span>
                {online && p.id === meId ? <span className="text-[13px] text-mut">Du</span> : !p.userId && <span className="text-[13px] text-mut">Gast</span>}
                {editable && <span className="text-[14px] text-link">Ändern</span>}
              </Row>
            )}
          </div>
        );
      })}
    </Card>
  );
}
