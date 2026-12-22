"use client";

import type { NearField } from "@/vision/board";

/** One question for an unsure dart: which of these fields is it? One tap answers it. */
export function FieldChoice({ title, choices, onPick, onOther }: { title: string; choices: NearField[]; onPick: (f: NearField) => void; onOther: () => void }) {
  return (
    <div className="rounded-lg border border-warn p-2.5" data-choice>
      <div className="mb-2 text-sm font-semibold text-warn">{title}: Welches Feld?</div>
      <div className="flex gap-2">
        {choices.map((c) => (
          <button key={c.score.label} className="h-16 min-w-0 flex-1 rounded-lg bg-background text-2xl font-bold tabular-nums" onClick={() => onPick(c)}>
            {c.score.label}
          </button>
        ))}
        <button className="h-16 min-w-0 flex-1 rounded-lg bg-background text-sm text-foreground/70" onClick={onOther}>
          Anderes
        </button>
      </div>
    </div>
  );
}
