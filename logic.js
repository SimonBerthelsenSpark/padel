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
 * - Makkere og modstandere trækkes 100 % tilfældigt.
 * - Er der ikke plads til alle, sidder dem over, der har siddet mindst over indtil nu
 *   (tilfældigt blandt dem med samme antal), så alle får lige mange kampe.
 */
export function makeRound(playerIds, courtNames, sitOutCounts = {}, rnd = Math.random) {
  const courts = Math.min(courtNames.length, Math.floor(playerIds.length / 4));
  const sitCount = playerIds.length - courts * 4;
  const ordered = shuffle(playerIds, rnd).sort(
    (a, b) => (sitOutCounts[a] || 0) - (sitOutCounts[b] || 0)
  ); // stabil sortering → tilfældig rækkefølge inden for samme antal
  const sitOut = ordered.slice(0, sitCount);
  const players = shuffle(ordered.slice(sitCount), rnd);
  const matches = [];
  for (let c = 0; c < courts; c++) {
    const p = players.slice(c * 4, c * 4 + 4);
    matches.push({ court: c, courtName: courtNames[c], teamA: [p[0], p[1]], teamB: [p[2], p[3]] });
  }
  return { matches, sitOut };
}

/** Samlet stilling ud fra alle kampe med indtastet score. */
export function standings(participants, matches) {
  const rows = {};
  const row = (id, name) =>
    (rows[id] ||= { id, name: name || participants[id]?.nickname || 'Ukendt', points: 0, played: 0, wins: 0, draws: 0, diff: 0 });
  Object.entries(participants || {}).forEach(([id, p]) => row(id, p.nickname));
  for (const m of matches) {
    if (m.scoreA == null || m.scoreB == null) continue;
    const sides = [
      [m.teamA, m.teamANames, m.scoreA, m.scoreB],
      [m.teamB, m.teamBNames, m.scoreB, m.scoreA],
    ];
    for (const [ids, names, own, opp] of sides) {
      ids.forEach((id, i) => {
        const r = row(id, names?.[i]);
        r.points += own;
        r.played += 1;
        r.diff += own - opp;
        if (own > opp) r.wins += 1;
        else if (own === opp) r.draws += 1;
      });
    }
  }
  return Object.values(rows).sort(
    (a, b) => b.points - a.points || b.wins - a.wins || b.diff - a.diff || a.name.localeCompare(b.name, 'da')
  );
}

/** Hvor mange gange hver spiller har siddet over. */
export function sitOutCounts(sitOutsByRound) {
  const counts = {};
  Object.values(sitOutsByRound || {}).forEach((ids) => ids.forEach((id) => (counts[id] = (counts[id] || 0) + 1)));
  return counts;
}
