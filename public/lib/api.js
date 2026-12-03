export async function createGame() {
  const response = await fetch('/api/games', {
    method: 'POST',
    headers: { accept: 'application/json' },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'No se pudo crear la partida');
  }
  return data;
}

export async function checkGame(code) {
  const response = await fetch(`/api/games/${encodeURIComponent(code)}`, {
    headers: { accept: 'application/json' },
  });
  if (response.status === 404) return { exists: false };
  if (!response.ok) return { exists: true };
  const data = await response.json().catch(() => ({}));
  return { exists: true, ...data };
}
