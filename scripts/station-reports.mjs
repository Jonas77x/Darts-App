// Reads what the camera stations sent ("Claude schaut mit") and writes it to a folder:
// one JSON per report and the picture as JPEG.
//   STATION_READER_KEY=... node scripts/station-reports.mjs [outDir] [afterId]
// The reader key is never stored in the repository; only its SHA-256 hash is in the
// database (workflow "Station-Speicher einrichten").
import fs from "node:fs";
import path from "node:path";

const URL = "https://jjadgmjbeemosztddwkw.supabase.co";
const KEY = "sb_publishable_1HoX8O4G8FOpIm24g0RAEQ_YvOt63Xh";
const reader = process.env.STATION_READER_KEY;
if (!reader) throw new Error("STATION_READER_KEY fehlt");
const out = process.argv[2] ?? "/tmp/station-reports";
let after = Number(process.argv[3] ?? (fs.existsSync(path.join(out, "last-id")) ? fs.readFileSync(path.join(out, "last-id"), "utf8") : 0));
fs.mkdirSync(out, { recursive: true });

for (;;) {
  const res = await fetch(`${URL}/rest/v1/rpc/station_reports_since`, {
    method: "POST",
    headers: { apikey: KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ reader_key: reader, after_id: after, max_rows: 100 }),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const rows = await res.json();
  if (!rows.length) break;
  for (const r of rows) {
    const name = `${String(r.id).padStart(6, "0")}-${r.kind}`;
    if (r.image) fs.writeFileSync(path.join(out, `${name}.jpg`), Buffer.from(r.image, "base64"));
    fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ ...r, image: r.image ? `${name}.jpg` : null }, null, 1));
    console.log(r.id, r.created_at, r.device, r.session, r.kind, r.kind === "log" ? `${r.data.entries.length} Einträge` : JSON.stringify(r.data).slice(0, 160));
    after = r.id;
  }
  fs.writeFileSync(path.join(out, "last-id"), String(after));
}
