import { polar, RADII, SEGMENTS, WIRES, type Point } from "@/vision/board";
import { applyH, type Mat3 } from "@/vision/homography";

/** Draw the board's wires (rings and segment lines) through a board->screen homography. */
export function drawBoardWires(ctx: CanvasRenderingContext2D, boardToScreen: Mat3, color = "rgba(0,255,140,0.85)", width = 1.5, numbers = true) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  const rings = [WIRES.innerBull, WIRES.outerBull, WIRES.trebleInner, WIRES.trebleOuter, WIRES.doubleInner, WIRES.doubleOuter];
  for (const r of rings) {
    ctx.beginPath();
    for (let a = 0; a <= 360; a += 4) {
      const p = applyH(boardToScreen, polar(r, a));
      if (a === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  }
  for (let i = 0; i < 20; i++) {
    const a = 9 + 18 * i;
    const p0 = applyH(boardToScreen, polar(WIRES.outerBull, a));
    const p1 = applyH(boardToScreen, polar(WIRES.doubleOuter, a));
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }
  if (numbers) {
    ctx.fillStyle = color;
    ctx.font = "bold 13px -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    SEGMENTS.forEach((n, i) => {
      const p = applyH(boardToScreen, polar(RADII.doubleOuter + 22, 90 - 18 * i));
      ctx.fillText(String(n), p.x, p.y);
    });
  }
  ctx.restore();
}

export function drawMarker(ctx: CanvasRenderingContext2D, p: Point, color: string, label?: string, r = 7) {
  ctx.save();
  ctx.strokeStyle = "black";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(p.x - r - 5, p.y);
  ctx.lineTo(p.x - 2, p.y);
  ctx.moveTo(p.x + 2, p.y);
  ctx.lineTo(p.x + r + 5, p.y);
  ctx.moveTo(p.x, p.y - r - 5);
  ctx.lineTo(p.x, p.y - 2);
  ctx.moveTo(p.x, p.y + 2);
  ctx.lineTo(p.x, p.y + r + 5);
  ctx.stroke();
  if (label) {
    ctx.font = "bold 14px -apple-system, sans-serif";
    ctx.fillStyle = "black";
    ctx.fillText(label, p.x + r + 5, p.y - r - 3);
    ctx.fillStyle = color;
    ctx.fillText(label, p.x + r + 4, p.y - r - 4);
  }
  ctx.restore();
}
