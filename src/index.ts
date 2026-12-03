import type { Env } from './types';

export { GameRoom } from './room';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return json({ ok: true, service: 'rueda-quiz', now: Date.now() });
    }

    if (url.pathname === '/api/games' && request.method === 'POST') {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const code = newCode();
        const id = env.GAME_ROOM.idFromName(code);
        const stub = env.GAME_ROOM.get(id);
        const response = await stub.fetch(`https://room/init?code=${code}`, {
          method: 'POST',
        });

        if (response.status === 200) {
          const data = (await response.json()) as { code: string; hostToken: string };
          return json({
            ...data,
            playUrl: `${url.origin}/#/jugar/${data.code}`,
            screenUrl: `${url.origin}/#/sala/${data.code}`,
          });
        }
      }

      return json({ error: 'No se pudo crear la sala. Inténtalo de nuevo.' }, 500);
    }

    const match = url.pathname.match(/^\/api\/games\/([A-Z0-9]{6})\/ws$/);
    if (match) {
      const id = env.GAME_ROOM.idFromName(match[1]!);
      return env.GAME_ROOM.get(id).fetch(request);
    }

    const info = url.pathname.match(/^\/api\/games\/([A-Z0-9]{6})$/);
    if (info) {
      const id = env.GAME_ROOM.idFromName(info[1]!);
      return env.GAME_ROOM.get(id).fetch(new Request('https://room/info'));
    }

    return json({ error: 'No encontrado' }, 404);
  },
};
