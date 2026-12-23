/**
 * A short, cheeky match report ("Spielbericht") built from the real numbers of
 * a finished match. Friendly teasing, never mean. The choice of lines is
 * seeded by the game id, so the same match always gets the same text.
 */
import { average, type PlayerStats } from "./stats";

type Input = {
  seed: string;
  names: string[];
  winner: number;
  score: number[];
  stats: PlayerStats[];
  /** Start score of the legs: a short leg is only worth a word from 501 on. */
  start: number;
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function pick<T>(list: T[], seed: number, salt: number): T {
  return list[(seed + salt * 7919) % list.length];
}

const fmt = (x: number) => x.toLocaleString("de-DE", { maximumFractionDigits: 1, minimumFractionDigits: 1 });

export function matchReport({ seed, names, winner, score, stats, start }: Input): string {
  const s = hash(seed);
  const w = names[winner];
  const wSt = stats[winner];
  const loserIdx = names.length === 2 ? 1 - winner : stats.map((x, i) => [average(x), i]).filter(([, i]) => i !== winner).sort((a, b) => a[0] - b[0])[0][1];
  const l = names[loserIdx];
  const lSt = stats[loserIdx];
  const result = names.length === 2 ? `${score[winner]}:${score[loserIdx]}` : "";
  const margin = names.length === 2 ? score[winner] - score[loserIdx] : 0;
  const out: string[] = [];

  // 1. How the winner won.
  if (names.length === 2 && score[loserIdx] === 0) {
    out.push(pick([`${w} gewinnt ${result} und lässt ${l} nicht mal ein Leg zum Trösten.`, `Zu null! ${w} räumt ${l} mit ${result} ab, das war eher ein Hausbesuch als ein Match.`, `${result}. ${l} hat heute vor allem zugeschaut, und zwar aus nächster Nähe.`], s, 1));
  } else if (names.length === 2 && margin === 1 && score[winner] >= 3) {
    out.push(pick([`Krimi am Board: ${w} zittert sich zum ${result}.`, `${w} gewinnt ${result}, aber die Nerven sind jetzt auch durch.`, `Knapper geht es kaum: ${result} für ${w}. ${l} darf sich ein bisschen ärgern.`], s, 2));
  } else if (wSt.highestFinish >= 100) {
    out.push(pick([`${w} macht kurzen Prozess${result ? `: ${result}` : ""} und ein ${wSt.highestFinish}er-Finish, bei dem sogar die Scheibe kurz geklatscht hat.`, `${w} gewinnt${result ? ` ${result}` : ""} und checkt die ${wSt.highestFinish} aus, als wäre es ein Kinderspiel.`], s, 3));
  } else {
    out.push(pick([`${w} gewinnt${result ? ` ${result}` : ""}, ohne großes Drama.`, `Sieg für ${w}${result ? ` (${result})` : ""}. Solide Arbeit, der Applaus hält sich in Grenzen.`, `${w} holt sich das Match${result ? ` mit ${result}` : ""} und tut so, als wäre das alles geplant gewesen.`], s, 4));
  }

  // 2. Something about the loser (the funniest true fact wins).
  const missed = lSt.checkoutAttempts - lSt.checkouts;
  if (missed >= 6) {
    out.push(pick([`${l} hat ${lSt.checkoutAttempts} Darts auf die Doppel geworfen und ${lSt.checkouts} getroffen. Die Doppel haben inzwischen eine einstweilige Verfügung beantragt.`, `${l} und die Doppel: ${lSt.checkoutAttempts} Versuche, ${lSt.checkouts} Treffer. Eine Beziehung mit Luft nach oben.`], s, 5));
  } else if (lSt.busts >= 2) {
    out.push(pick([`${l} hat sich ${lSt.busts}-mal überworfen. Mathe war wohl nicht das Lieblingsfach.`, `${lSt.busts} Mal überworfen: ${l} wollte offensichtlich mehr Punkte, als es gibt.`], s, 6));
  } else if (lSt.t180 > 0) {
    out.push(`${l} wirft eine 180 und verliert trotzdem. Kunst ist, wenn es keiner versteht.`);
  } else if (average(lSt) > 0 && average(lSt) < 40) {
    out.push(pick([`${l} spielt einen Schnitt von ${fmt(average(lSt))}. Die Scheibe hat sich bedankt, dass sie geschont wurde.`, `Schnitt ${fmt(average(lSt))} für ${l}: Die Darts waren heute eher auf Sightseeing.`], s, 7));
  } else if (average(lSt) >= average(wSt) && average(lSt) > 0) {
    out.push(`Fun Fact: ${l} hatte den besseren Schnitt (${fmt(average(lSt))}) und verliert trotzdem. Darts ist manchmal ungerecht.`);
  } else {
    out.push(pick([`${l} nimmt es sportlich. Hoffentlich.`, `${l} kündigt schon die Revanche an, natürlich.`, `${l} hat heute alles gegeben. Es war nur nicht genug.`], s, 8));
  }

  // 3. A highlight, if there is one.
  if (wSt.t180 >= 2) out.push(`${wSt.t180} mal 180 von ${w}. Angeber.`);
  else if (start >= 501 && wSt.bestLeg > 0 && wSt.bestLeg <= 15) {
    const leg = `Bestes Leg: ${wSt.bestLeg} Darts.`;
    out.push(pick([`${leg} Da wurde kurz Fernsehen gespielt.`, `${leg} ${l} hat noch nach dem Bier gegriffen, da war es schon vorbei.`, `${leg} Bitte einmal die Taschen auf Zielfernrohre kontrollieren.`, `${leg} So schnell war hier sonst nur die Pizza weg.`], s, 9));
  }

  return out.join(" ");
}
