// End-to-end check of the station page with a synthetic camera video.
//   node e2e/station.mjs <video.y4m> <sequence.json> [outDir]
// Serves ./out on localhost, feeds the video as the camera, injects the
// calibration and reads the detected visits from the page.
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const [video, seqFile, outDir = "/tmp/e2e-out"] = process.argv.slice(2);
const meta = JSON.parse(fs.readFileSync(seqFile, "utf8"));
fs.mkdirSync(outDir, { recursive: true });

const root = path.resolve("out");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json", ".mjs": "text/javascript", ".wasm": "application/wasm" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": types[path.extname(f)] ?? "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(4173, r));

const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`],
});
const page = await browser.newPage({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 1 });
page.on("console", (m) => { if (m.type() === "error") console.log("console:", m.text()); });
// FAIL_AI=1: the first request for every file of the tip AI fails, as on a phone whose network is just waking up.
const aiRequests = {};
await page.route(/\/(ort|models)\//, (route) => {
  const file = new URL(route.request().url()).pathname.split("/").pop();
  const n = (aiRequests[file] = (aiRequests[file] ?? 0) + 1);
  if (!process.env.FAIL_AI || n > 1) return route.continue();
  return file.endsWith(".wasm") ? route.fulfill({ status: 503, body: "" }) : route.abort();
});
// tests must not send anything to the online database
await page.addInitScript(() => localStorage.setItem("darts.options.v2", JSON.stringify({ shareWithClaude: false })));
// the technical figures are only shown to admins
await page.addInitScript(() => localStorage.setItem("darts.member.v1", JSON.stringify({ uid: "test", admin: true, meId: null })));
await page.goto("http://localhost:4173/station/");
// AUTO=1: no stored calibration, the station has to find the board itself.
if (!process.env.AUTO) {
  await page.evaluate((m) => {
    localStorage.setItem("darts.calibration.v1", JSON.stringify({ points: m.calibration.map(([x, y]) => ({ x, y })), width: m.width, height: m.height, savedAt: 0 }));
  }, meta);
  await page.reload();
}
await page.getByRole("button", { name: "Kamera starten" }).click();
if (process.env.AUTO) {
  await page.waitForSelector("text=Scheibe gefunden", { timeout: 30000 });
  await page.screenshot({ path: `${outDir}/auto-found.png`, fullPage: true });
  await page.getByRole("button", { name: /Passt/ }).click();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("darts.calibration.v1")));
  const err = Math.max(...stored.points.map((p, i) => Math.hypot(p.x - meta.calibration[i][0], p.y - meta.calibration[i][1])));
  console.log("auto calibration max point error px:", err.toFixed(2));
}
await page.waitForSelector("text=Letzte Aufnahmen", { timeout: 20000 });
await page.screenshot({ path: `${outDir}/live-start.png` });
await page.locator("text=KI-Modell für die Spitze").locator("..").filter({ hasText: "aktiv" }).waitFor({ timeout: 60000 });
console.log("requests for the tip AI:", JSON.stringify(aiRequests));
console.log("tip model:", (await page.locator("text=KI-Modell für die Spitze").locator("..").innerText()).replace(/\s+/g, " "));

// Wait for the visits to be scored. The fake camera loops the video and the
// station may start in the middle of a visit, so wait for one more visit than
// expected and look for every expected visit among those found.
const expected = meta.visits.length;
const deadline = Date.now() + 150000;
let visits = [];
while (Date.now() < deadline) {
  visits = await page.$$eval('section[data-section="history"] div.flex.items-center.gap-2', (rows) =>
    rows.map((r) => Array.from(r.querySelectorAll("button")).map((b) => b.textContent.trim())),
  );
  if (visits.length >= expected + 1) break;
  await page.waitForTimeout(1000);
}
await page.screenshot({ path: `${outDir}/live-end.png`, fullPage: true });
const got = visits.reverse().map((v) => v.slice().sort().join(" "));
console.log(`erkannt (in Reihenfolge): ${got.join(" | ")}`);
let ok = 0;
meta.visits.forEach((v, i) => {
  const exp = v.darts.map((d) => d.label).sort().join(" ");
  const good = got.includes(exp);
  if (good) ok++;
  console.log(`Aufnahme ${i + 1}: erwartet ${exp} ${good ? "OK" : "FEHLER"}`);
});
console.log(`${ok}/${meta.visits.length} Aufnahmen richtig`);
await browser.close();
server.close();
process.exit(got.length >= expected ? 0 : 1);
