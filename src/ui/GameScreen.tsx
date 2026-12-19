"use client";

import { isX01 } from "@/logic/evening";
import ModeScoring from "./ModeScoring";
import Scoring from "./Scoring";

/** The scoring screen that fits the game: X01 or Cricket / Around the Clock / Shanghai. */
export default function GameScreen(props: React.ComponentProps<typeof Scoring>) {
  return isX01(props.game) ? <Scoring {...props} /> : <ModeScoring {...props} />;
}
