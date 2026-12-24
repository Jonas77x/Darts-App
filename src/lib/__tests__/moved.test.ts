import { describe, expect, it } from "vitest";
import { newAddress } from "../moved";

const TO = "https://neu.github.io";

describe("newAddress", () => {
  it("keeps the page and an invitation code, without the old sub-path", () => {
    expect(newAddress(TO, "/Darts-App", { pathname: "/Darts-App/", search: "?code=ABC123" })).toBe(`${TO}/?code=ABC123`);
    expect(newAddress(TO, "/Darts-App", { pathname: "/Darts-App/turnier/", search: "?id=x1" })).toBe(`${TO}/turnier/?id=x1`);
    expect(newAddress(TO, "/Darts-App", { pathname: "/Darts-App", search: "" })).toBe(`${TO}/`);
  });
  it("works without a sub-path", () => {
    expect(newAddress(TO, "", { pathname: "/station/", search: "" })).toBe(`${TO}/station/`);
  });
});
