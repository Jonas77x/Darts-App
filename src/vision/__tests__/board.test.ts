import { describe, expect, it } from "vitest";
import { calibrationBoardPoints, distanceToWire, fieldCentre, fieldsNear, parseScore, polar, RADII, scoreAt, SEGMENTS } from "../board";

describe("scoreAt", () => {
  it("scores bulls", () => {
    expect(scoreAt({ x: 0, y: 0 }).label).toBe("Bull");
    expect(scoreAt({ x: 0, y: 0 }).points).toBe(50);
    expect(scoreAt({ x: 10, y: 0 }).label).toBe("25");
  });
  it("finds the 20 at the top and the 3 at the bottom", () => {
    expect(scoreAt({ x: 0, y: 50 }).label).toBe("20");
    expect(scoreAt({ x: 0, y: 103 }).label).toBe("T20");
    expect(scoreAt({ x: 0, y: 166 }).label).toBe("D20");
    expect(scoreAt({ x: 0, y: -50 }).label).toBe("3");
    expect(scoreAt({ x: 50, y: 0 }).label).toBe("6");
    expect(scoreAt({ x: -50, y: 0 }).label).toBe("11");
  });
  it("counts darts outside the double ring as 0", () => {
    expect(scoreAt({ x: 0, y: 180 }).points).toBe(0);
  });
  it("walks clockwise through all segments", () => {
    SEGMENTS.forEach((n, i) => {
      expect(scoreAt(polar(60, 90 - 18 * i)).segment).toBe(n);
    });
  });
  it("counts a dart just inside the wire as treble or double", () => {
    // measured tips of real darts that the players had to correct
    expect(scoreAt(polar(98.4, 90 - 10)).label).toBe("T1");
    expect(scoreAt(polar(98.4, 90 - 25)).label).toBe("T1");
    expect(scoreAt(polar(161.43, 90 - 54)).label).toBe("D4");
    // ... and of darts beside the ring
    expect(scoreAt(polar(107.9, 90 - 19)).label).toBe("1");
    expect(scoreAt(polar(160.8, 90 - 300)).label).toBe("9");
  });
  it("puts the field centre inside the field", () => {
    for (const label of ["T20", "D16", "5", "25", "Bull", "T19", "D1"]) {
      const s = parseScore(label)!;
      expect(scoreAt(fieldCentre(s)).label).toBe(s.label);
    }
  });
});

describe("calibration points", () => {
  it("lie on wires at the double ring", () => {
    for (const p of calibrationBoardPoints()) {
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(RADII.doubleOuter, 6);
      expect(distanceToWire(p)).toBeLessThan(1);
    }
  });
  it("top point sits between 5 and 20", () => {
    const [top] = calibrationBoardPoints();
    expect(scoreAt(polar(150, 99.5)).segment).toBe(5);
    expect(scoreAt(polar(150, 98.5)).segment).toBe(20);
    expect(top.y).toBeGreaterThan(160);
  });
});

describe("parseScore", () => {
  it("parses common labels", () => {
    expect(parseScore("T20")!.points).toBe(60);
    expect(parseScore("d16")!.points).toBe(32);
    expect(parseScore("bull")!.points).toBe(50);
    expect(parseScore("25")!.points).toBe(25);
    expect(parseScore("0")!.points).toBe(0);
    expect(parseScore("T21")).toBeNull();
  });
});

describe("fieldsNear", () => {
  const labels = (p: { x: number; y: number }, reach: number) => fieldsNear(p, reach).map((f) => f.score.label);
  it("offers the field of the tip first, then its neighbours", () => {
    expect(labels({ x: 0, y: 98 }, 3)).toEqual(["20", "T20"]);
    expect(labels(polar(130, 81.5), 3.5)).toEqual(["20", "1"]);
    expect(labels({ x: 0, y: 169 }, 3)).toEqual(["D20", "0"]);
    expect(labels({ x: 0, y: 130 }, 3)).toEqual(["20"]);
  });
  it("gives a point that really lies in the offered field", () => {
    for (const f of fieldsNear(polar(100, 80), 10)) expect(scoreAt(f.tip).label).toBe(f.score.label);
  });
});
