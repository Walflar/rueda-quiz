/**
 * Premios de final de partida a partir de las estadísticas que envía el servidor.
 * Se calculan en el cliente para que la TV y los móviles muestren lo mismo.
 */
export function computeAwards(players = []) {
  const list = [];
  if (!players.length) return list;

  const streak = [...players].sort(
    (a, b) => (b.bestStreak ?? 0) - (a.bestStreak ?? 0),
  )[0];
  if (streak && (streak.bestStreak ?? 0) >= 2) {
    list.push({
      icon: '🔥',
      title: 'Racha de oro',
      player: streak,
      detail: `${streak.bestStreak} aciertos seguidos`,
    });
  }

  const fastest = players
    .filter((player) => typeof player.fastestMs === 'number')
    .sort((a, b) => a.fastestMs - b.fastestMs)[0];
  if (fastest) {
    list.push({
      icon: '⚡',
      title: 'El más rápido',
      player: fastest,
      detail: `${(fastest.fastestMs / 1000).toFixed(1)} s`,
    });
  }

  // Francotirador: al menos 2 aciertos y un 60 % de precisión. El desempate
  // premia a quien acumuló más aciertos, no a quien respondió menos.
  const shooters = players
    .map((player) => {
      const correct = player.correctCount ?? 0;
      const total = correct + (player.wrongCount ?? 0);
      return { player, correct, total, accuracy: total ? correct / total : 0 };
    })
    .filter((entry) => entry.correct >= 2 && entry.accuracy >= 0.6)
    .sort((a, b) => b.accuracy - a.accuracy || b.correct - a.correct)[0];
  if (shooters) {
    list.push({
      icon: '🎯',
      title: 'Francotirador',
      player: shooters.player,
      detail: `${Math.round(shooters.accuracy * 100)}% de acierto`,
    });
  }

  // Cero patatero: quien más falló; si hay empate, el que menos acertó.
  const unlucky = [...players].sort(
    (a, b) =>
      (b.wrongCount ?? 0) - (a.wrongCount ?? 0) ||
      (a.correctCount ?? 0) - (b.correctCount ?? 0),
  )[0];
  if (unlucky && (unlucky.wrongCount ?? 0) >= 2) {
    list.push({
      icon: '😅',
      title: 'Cero patatero',
      player: unlucky,
      detail: `${unlucky.wrongCount} fallos`,
    });
  }

  return list;
}
