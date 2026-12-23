"use client";

import { detector, type DetectorState } from "@/lib/detector";
import AutoSetup from "./AutoSetup";
import Calibrator from "./Calibrator";

/** Finding the board: by itself, with the zoom, or by hand with four points. Shown below the live picture. */
export function CameraSetup({ state }: { state: DetectorState }) {
  const { phase, zoom, zoomSupported, autoZoom, notice, cal, calFrame, manualStart, zoomGen } = state;
  if (phase === "calibrate" && calFrame)
    return (
      <Calibrator
        frame={calFrame}
        initial={manualStart}
        onRetake={() => detector().retakeManual()}
        onCancel={() => detector().openAutoSetup()}
        onDone={(pts) => detector().acceptCalibration(pts, calFrame)}
      />
    );
  if (phase !== "auto") return null;
  const zoomBy = (f: number) => {
    detector().setAutoZoom(false);
    if (zoom) void detector().changeZoom(zoom.value * f);
  };
  return (
    <>
      <AutoSetup
        key={zoomGen}
        grab={detector().grabStill}
        onAccept={detector().acceptCalibration}
        onManual={detector().openManual}
        onCancel={cal ? () => detector().cancelSetup() : undefined}
        onPoints={detector().onSetupPoints}
      />
      {zoom && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-panel p-3 text-sm">
          <span>
            Zoom <b className="tabular-nums">{zoom.value.toFixed(1)}×</b>
            <span className="text-foreground/60">{autoZoom ? " – stellt sich selbst ein" : ""}</span>
          </span>
          <button className="rounded-lg bg-background px-4 py-2 text-lg" aria-label="Weiter weg zoomen" onClick={() => zoomBy(1 / 1.2)}>
            −
          </button>
          <button className="rounded-lg bg-background px-4 py-2 text-lg" aria-label="Näher heran zoomen" onClick={() => zoomBy(1.2)}>
            +
          </button>
          {!autoZoom && (
            <button className="rounded-lg bg-background px-3 py-2" onClick={() => detector().setAutoZoom(true)}>
              Automatisch
            </button>
          )}
        </div>
      )}
      {notice && <div className="rounded-md bg-sky-950 px-3 py-2 text-sm text-white">{notice}</div>}
      {zoomSupported === false && (
        <p className="px-1 text-xs text-foreground/60">Dieses iPhone lässt die Webseite nicht zoomen. Ist die Scheibe klein im Bild, stell das Handy näher an die Scheibe.</p>
      )}
    </>
  );
}
