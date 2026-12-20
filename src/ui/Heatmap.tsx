"use client";

import { useState } from "react";
import { RADII, SEGMENTS } from "@/vision/board";

/** Sequential scale on the dark plate: one hue (cyan), dark → bright. */
const STEPS = ["#2a3a44", "#2f5866", "#3a7b8a", "#4aa3b3", "#62d8e8"];
const EMPTY = "#262a32";

function colour(n: number, max: number): string {
  if (!n || !max) return EMPTY;
  const k = Math.min(STEPS.length - 1, Math.floor((n / max) * STEPS.length));
  return STEPS[k];
}

function sector(r0: number, r1: number, a0: number, a1: number): string {
  const p = (r: number, a: number) => {
    const t = (a * Math.PI) / 180;
    return `${(r * Math.cos(t)).toFixed(2)} ${(-r * Math.sin(t)).toFixed(2)}`;
  };
  return `M${p(r0, a0)} L${p(r1, a0)} A${r1} ${r1} 0 0 0 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 0 1 ${p(r0, a0)}Z`;
}

const name = (seg: number, mult: number) => (seg === 0 ? "Daneben" : seg === 25 ? (mult === 2 ? "Bull" : "25") : `${mult === 3 ? "T" : mult === 2 ? "D" : ""}${seg}`);

/** Dartboard coloured by how many darts landed in each field. Tap a field for its number. */
export function Heatmap({ fields, total }: { fields: Map<string, number>; total: number }) {
  const [sel, setSel] = useState<string | null>(null);
  const count = (seg: number, mult: number) => fields.get(`${seg}-${mult}`) ?? 0;
  const max = Math.max(1, ...[...fields.entries()].filter(([k]) => k !== "0-0").map(([, v]) => v));
  const rings: [number, number, number][] = [
    [RADII.outerBull, RADII.trebleInner, 1],
    [RADII.trebleInner, RADII.trebleOuter, 3],
    [RADII.trebleOuter, RADII.doubleInner, 1],
    [RADII.doubleInner, RADII.doubleOuter, 2],
  ];
  const selParts = sel?.split("-").map(Number);
  const selCount = selParts ? count(selParts[0], selParts[1]) : 0;
  const pick = (seg: number, mult: number) => setSel(`${seg}-${mult}`);
  const isSel = (seg: number, mult: number) => sel === `${seg}-${mult}`;
  const top = [...fields.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);

  return (
    <div className="flex flex-col gap-3">
      <svg viewBox="-200 -200 400 400" className="mx-auto w-full max-w-[340px]" role="img" aria-label="Heatmap: wo deine Darts landen">
        <circle r={198} fill="#14161b" />
        {SEGMENTS.map((seg, i) => {
          const mid = 90 - 18 * i;
          return rings.map(([r0, r1, mult]) => (
            <path
              key={`${seg}-${r0}`}
              d={sector(r0, r1, mid - 9, mid + 9)}
              fill={colour(count(seg, mult), max)}
              stroke={isSel(seg, mult) ? "#ffe100" : "#14161b"}
              strokeWidth={isSel(seg, mult) ? 3 : 1}
              onClick={() => pick(seg, mult)}
              className="cursor-pointer"
            >
              <title>{`${name(seg, mult)}: ${count(seg, mult)}`}</title>
            </path>
          ));
        })}
        <circle r={RADII.outerBull} fill={colour(count(25, 1), max)} stroke={isSel(25, 1) ? "#ffe100" : "#14161b"} strokeWidth={isSel(25, 1) ? 3 : 1} onClick={() => pick(25, 1)} />
        <circle r={RADII.innerBull} fill={colour(count(25, 2), max)} stroke={isSel(25, 2) ? "#ffe100" : "#14161b"} strokeWidth={isSel(25, 2) ? 3 : 1} onClick={() => pick(25, 2)} />
        {SEGMENTS.map((seg, i) => {
          const t = ((90 - 18 * i) * Math.PI) / 180;
          return (
            <text key={seg} x={185 * Math.cos(t)} y={-185 * Math.sin(t)} textAnchor="middle" dominantBaseline="central" fontSize="17" fontWeight="700" fill="#c9ced8">
              {seg}
            </text>
          );
        })}
      </svg>
      <div className="flex items-center justify-between gap-3 px-1 text-[12px] font-semibold text-mut">
        <span>wenig</span>
        <span className="flex h-2.5 flex-1 overflow-hidden rounded-full">
          {STEPS.map((c) => (
            <span key={c} className="flex-1" style={{ background: c }} />
          ))}
        </span>
        <span>viel</span>
      </div>
      <div className="min-h-[22px] text-center text-[15px] font-semibold">
        {sel && selParts ? (
          <>
            {name(selParts[0], selParts[1])}: {selCount} {selCount === 1 ? "Dart" : "Darts"} ({total ? Math.round((selCount / total) * 100) : 0} %)
          </>
        ) : (
          <span className="text-mut">Tippe auf ein Feld für die genaue Zahl.</span>
        )}
      </div>
      <div className="overflow-hidden rounded-[10px] bg-card">
        <div className="px-4 pb-1 pt-2.5 text-[12px] font-bold uppercase tracking-[.08em] text-mut">Häufigste Felder</div>
        {top.map(([k, v]) => {
          const [s, m] = k.split("-").map(Number);
          return (
            <div key={k} className="num flex items-center justify-between border-t border-line px-4 py-2 text-[15px]">
              <span className="font-bold">{name(s, m)}</span>
              <span className="text-mut">
                {v} Darts · {Math.round((v / Math.max(1, total)) * 100)} %
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
