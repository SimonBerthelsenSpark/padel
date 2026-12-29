// Ren Americano-logik (ingen Firebase) – kan testes isoleret.

export function shuffle(arr, rnd = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Laver én helt tilfældig runde.
 * - Makkere, modstandere og bane trækkes 100 % tilfældigt.
 * - Er der ikke plads til alle, sidder dem over, der har spillet FLEST kampe
 *   (dernæst siddet mindst over, dernæst tilfældigt). Så er forskellen i antal kampe
 *   aldrig mere end 1 – også når nogen kommer til undervejs.
 */
export function makeRound(playerIds, courtNames, { played = {}, sat = {} } = {}, rnd = Math.random) {
  const courts = Math.min(courtNames.length, Math.floor(playerIds.length / 4));
  const sitCount = playerIds.length - courts * 4;
  const ordered = shuffle(playerIds, rnd).sort(
    (a, b) => (played[b] || 0) - (played[a] || 0) || (sat[a] || 0) - (sat[b] || 0)
  ); // stabil sortering → tilfældig rækkefølge ved lighed
  const sitOut = ordered.slice(0, sitCount);
  const players = shuffle(ordered.slice(sitCount), rnd);
  const matches = [];
  for (let c = 0; c < courts; c++) {
    const p = players.slice(c * 4, c * 4 + 4);
    matches.push({ court: c, courtName: courtNames[c], teamA: [p[0], p[1]], teamB: [p[2], p[3]] });
  }
  return { matches, sitOut };
}

/** Antal kampe pr. spiller (før en given runde). */
export function playedCounts(matches, beforeRound = Infinity) {
  const c = {};
  matches.filter((m) => m.round < beforeRound).forEach((m) => [...m.teamA, ...m.teamB].forEach((id) => (c[id] = (c[id] || 0) + 1)));
  return c;
}

/** Hvor mange gange hver spiller har siddet over. */
export function sitOutCounts(sitOutsByRound, beforeRound = Infinity) {
  const counts = {};
  Object.entries(sitOutsByRound || {}).forEach(([r, ids]) => {
    if (+r < beforeRound) ids.forEach((id) => (counts[id] = (counts[id] || 0) + 1));
  });
  return counts;
}

/**
 * Samlet stilling.
 * Kompensation: for hver runde man sidder over, får man sit eget gennemsnit pr. kamp
 * (afrundet). Så taber man ikke på at sidde over, når antallet af spillere ikke går op i 4.
 */
export function standings(participants, matches, sitOutsByRound = {}) {
  const rows = {};
  const row = (id, name) =>
    (rows[id] ||= { id, name: name || participants?.[id]?.nickname || "Ukendt", raw: 0, played: 0, wins: 0, diff: 0, sat: 0, bonus: 0, points: 0 });
  Object.entries(participants || {}).forEach(([id, p]) => row(id, p.nickname));
  for (const m of matches) {
    if (m.scoreA == null || m.scoreB == null) continue;
    for (const [ids, names, own, opp] of [
      [m.teamA, m.teamANames, m.scoreA, m.scoreB],
      [m.teamB, m.teamBNames, m.scoreB, m.scoreA],
    ]) {
      ids.forEach((id, i) => {
        const r = row(id, names?.[i]);
        r.raw += own; r.played += 1; r.diff += own - opp;
        if (own > opp) r.wins += 1;
      });
    }
  }
  // Kun runder hvor alle kampe har score tæller som oversidning (ellers ingen fair sammenligning endnu)
  const done = new Set();
  const byRound = {};
  matches.forEach((m) => (byRound[m.round] ||= []).push(m));
  Object.entries(byRound).forEach(([r, ms]) => ms.every((m) => m.scoreA != null) && done.add(+r));
  Object.entries(sitOutsByRound || {}).forEach(([r, ids]) => {
    if (done.has(+r)) ids.forEach((id) => rows[id] && (rows[id].sat += 1));
  });
  for (const r of Object.values(rows)) {
    r.bonus = r.played ? Math.round(r.raw / r.played) * r.sat : 0;
    r.points = r.raw + r.bonus;
  }
  return Object.values(rows).sort(
    (a, b) => b.points - a.points || b.wins - a.wins || b.diff - a.diff || a.name.localeCompare(b.name, "da")
  );
}

/** Foreslået antal runder ud fra tidsrum og point (inkl. ca. 2 min skift mellem runder). */
export const MIN_PER_MATCH = { 16: 10, 21: 13, 24: 15, 32: 20 };
export function suggestRounds(startTime, endTime, points) {
  const toMin = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return h * 60 + m; };
  let mins = toMin(endTime) - toMin(startTime);
  if (mins <= 0) mins += 24 * 60;
  const per = MIN_PER_MATCH[points] || Math.round(points * 0.55 + 2);
  return Math.max(1, Math.floor(mins / per));
}

/**
 * Planlægger runde `from`..`to` på forhånd. Fairness (hvem der sidder over) regnes videre
 * fra de kampe der allerede findes før `from`, og fra de runder der planlægges undervejs.
 */
export function planRounds(playerIds, courtNames, from, to, existingMatches = [], sitOutsByRound = {}, rnd = Math.random) {
  const played = playedCounts(existingMatches, from);
  const sat = sitOutCounts(sitOutsByRound, from);
  const rounds = [];
  for (let r = from; r <= to; r++) {
    const { matches, sitOut } = makeRound(playerIds, courtNames, { played, sat }, rnd);
    matches.forEach((m) => [...m.teamA, ...m.teamB].forEach((id) => (played[id] = (played[id] || 0) + 1)));
    sitOut.forEach((id) => (sat[id] = (sat[id] || 0) + 1));
    rounds.push({ round: r, matches, sitOut });
  }
  return rounds;
}
