import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 p-5" style={{ paddingTop: "max(env(safe-area-inset-top), 20px)" }}>
      <h1 className="text-3xl font-black">Darts</h1>
      <p className="text-foreground/70">Unsere Dart-App: Kamera zählt mit, Turniere und Saison-Rangliste kommen dazu.</p>
      <Link href="/station/" className="rounded-xl bg-accent px-5 py-4 text-lg font-semibold text-black">
        Kamera-Station starten →
      </Link>
      <div className="rounded-xl bg-panel p-4 text-sm text-foreground/70">
        <p className="mb-2 font-semibold text-foreground">Als App installieren (iPhone)</p>
        <ol className="list-decimal pl-5">
          <li>Diese Seite in Safari öffnen.</li>
          <li>Unten auf das Teilen-Symbol tippen.</li>
          <li>„Zum Home-Bildschirm“ wählen.</li>
        </ol>
      </div>
      <p className="text-xs text-foreground/40">Turniere, Accounts und Rangliste folgen, sobald die Erkennung sitzt.</p>
    </main>
  );
}
