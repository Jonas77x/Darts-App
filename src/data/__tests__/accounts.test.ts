import { describe, expect, it } from "vitest";
import { canEditPlayer, freeName, germanAuthError, nameTaken } from "../accounts";
import type { Player } from "../types";

const p = (x: Partial<Player>): Player => ({ id: "p", name: "X", color: "#000", updatedAt: 0, ...x });

describe("canEditPlayer", () => {
  it("own player yes, other account's player never (not even admins)", () => {
    expect(canEditPlayer(p({ userId: "me" }), "me", false, true)).toBe(true);
    expect(canEditPlayer(p({ userId: "other" }), "me", false, true)).toBe(false);
    expect(canEditPlayer(p({ userId: "other" }), "me", true, true)).toBe(false);
  });
  it("guests: whoever added them, and admins", () => {
    expect(canEditPlayer(p({ createdBy: "me" }), "me", false, true)).toBe(true);
    expect(canEditPlayer(p({ createdBy: "other" }), "me", false, true)).toBe(false);
    expect(canEditPlayer(p({ createdBy: "other" }), "me", true, true)).toBe(true);
  });
  it("local mode: everything, signed out online: nothing", () => {
    expect(canEditPlayer(p({ userId: "other" }), null, false, false)).toBe(true);
    expect(canEditPlayer(p({}), null, false, true)).toBe(false);
  });
});

describe("germanAuthError", () => {
  it("translates the usual Supabase messages", () => {
    expect(germanAuthError("Invalid login credentials")).toMatch(/Passwort falsch/);
    expect(germanAuthError("User already registered")).toMatch(/schon ein Konto/);
    expect(germanAuthError("Password should be at least 6 characters.")).toMatch(/zu kurz/);
    expect(germanAuthError("something else")).toBe("something else");
  });
});

describe("names", () => {
  const all = [p({ id: "1", name: "Ben" }), p({ id: "2", name: "ben 2 " })];
  it("finds another player with the same name, not the own one", () => {
    expect(nameTaken(" BEN", all)).toBe(true);
    expect(nameTaken("Ben", all, "1")).toBe(false);
    expect(nameTaken("Benno", all)).toBe(false);
  });
  it("adds the next free number, within 20 characters", () => {
    expect(freeName(" Anna ", all)).toBe("Anna");
    expect(freeName("Ben", all)).toBe("Ben 3");
    const long = "Maximilian Alexander";
    expect(freeName(long, [p({ name: long })])).toBe("Maximilian Alexand 2");
  });
});
