import type { Metadata } from "next";
import Station from "@/components/station/Station";
import { MOVED_TO } from "@/lib/moved";

export const metadata: Metadata = { title: "Station – Darts" };

export default function StationPage() {
  if (MOVED_TO)
    return (
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 p-6 text-lg">
        <h1 className="text-2xl font-bold">Wir sind umgezogen</h1>
        <p>Die Station hat eine neue Adresse:</p>
        <a className="font-bold underline [overflow-wrap:anywhere]" href={`${MOVED_TO}/station/`}>
          {MOVED_TO.replace("https://", "")}/station/
        </a>
      </main>
    );
  return <Station />;
}
