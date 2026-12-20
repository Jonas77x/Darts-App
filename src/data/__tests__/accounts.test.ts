import { describe, expect, it } from "vitest";
import { canEditPlayer, germanAuthError } from "../accounts";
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
