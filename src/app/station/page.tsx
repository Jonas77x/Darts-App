import type { Metadata } from "next";
import Station from "@/components/station/Station";

export const metadata: Metadata = { title: "Station – Darts" };

export default function StationPage() {
  return <Station />;
}
