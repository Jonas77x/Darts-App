import type { Tournament } from "@/data/types";

export const FORMAT: Record<Tournament["format"], string> = { ko: "K.-o.", groups_ko: "Gruppen + K.-o.", round_robin: "Jeder gegen Jeden" };
