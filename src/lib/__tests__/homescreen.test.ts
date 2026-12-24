import { describe, expect, it } from "vitest";
import { homeWayFor } from "../homescreen";

const iphone = (os: string, rest: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${rest}`;
const android = (rest: string, extra = "") => `Mozilla/5.0 (Linux; Android 10; K${extra}) AppleWebKit/537.36 (KHTML, like Gecko) ${rest}`;

describe("way to the home screen", () => {
  it("Safari on iPhone: from version 26 behind the three dots, before that at the bottom", () => {
    expect(homeWayFor(iphone("18_7", "Version/26.1 Mobile/15E148 Safari/604.1"), 5)).toBe("safari-more");
    expect(homeWayFor(iphone("18_7", "Version/27.0 Mobile/15E148 Safari/604.1"), 5)).toBe("safari-more");
    expect(homeWayFor(iphone("18_5", "Version/18.5 Mobile/15E148 Safari/604.1"), 5)).toBe("safari");
  });
  it("iPad says it is a Mac, a real Mac has no touch screen", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
    expect(homeWayFor(mac, 5)).toBe("ipad");
    expect(homeWayFor(mac, 0)).toBe("none");
  });
  it("other browsers and pages inside other apps on iPhone", () => {
    expect(homeWayFor(iphone("18_7", "CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1"), 5)).toBe("ios");
    expect(homeWayFor(iphone("18_7", "FxiOS/145.0 Mobile/15E148 Safari/604.1"), 5)).toBe("ios");
    expect(homeWayFor(iphone("18_7", "Mobile/15E148 Instagram 400.0"), 5)).toBe("ios-app");
    expect(homeWayFor(iphone("18_7", "Mobile/15E148"), 5)).toBe("ios-app");
  });
  it("Android and computers", () => {
    expect(homeWayFor(android("Chrome/143.0.0.0 Mobile Safari/537.36"), 5)).toBe("android");
    expect(homeWayFor(android("Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36", "; wv"), 5)).toBe("android-app");
    expect(homeWayFor("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", 10)).toBe("none");
  });
});
