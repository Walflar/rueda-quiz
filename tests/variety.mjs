/**
 * Mide la variedad del motor de preguntas.
 *
 * Uso: node tests/variety.mjs [numeroDePartidas]
 * Requiere el Worker en BASE_URL (por defecto http://127.0.0.1:8788).
 */

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8788';
const TOTAL = Number(process.argv[2] || 8);

function wsUrl(code, role, token) {
  const url = new URL(BASE);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `/api/games/${code}/ws`;
  url.searchParams.set('role', role);
  if (token) url.searchParams.set('token', token);
  return url.toString();
}

function makeClient(url) {
  const ws = new WebSocket(url);
  const queue = [];
  const waiters = [];
  const openPromise = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('No se pudo abrir el WebSocket')), {
      once: true,
    });
  });

  ws.addEventListener('message', (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    queue.push(data);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i];
      const index = queue.findIndex(waiter.predicate);
      if (index !== -1) {
        const [message] = queue.splice(index, 1);
        waiters.splice(i, 1);
        waiter.resolve(message);
      }
    }
  });

  function waitFor(predicate, label, timeout = 90000) {
    const index = queue.findIndex(predicate);
    if (index !== -1) return Promise.resolve(queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve };
      const timer = setTimeout(() => {
        const position = waiters.indexOf(waiter);
        if (position !== -1) waiters.splice(position, 1);
        reject(new Error(`Timeout esperando ${label}`));
      }, timeout);
      waiter.resolve = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
      waiters.push(waiter);
    });
  }

  return {
    ws,
    openPromise,
    waitFor,
    send: (message) => ws.send(JSON.stringify(message)),
    close: () => ws.close(),
    state: (predicate, label) =>
      waitFor((message) => message.type === 'state' && predicate(message.state), label),
  };
}

function normalize(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function playOne(index) {
  const started = Date.now();
  const created = await fetch(`${BASE}/api/games`, { method: 'POST' }).then((response) =>
    response.json(),
  );
  const host = makeClient(wsUrl(created.code, 'host', created.hostToken));
  await host.openPromise;
  host.send({ type: 'hello' });

  const player = makeClient(wsUrl(created.code, 'player'));
  await player.openPromise;
  player.send({ type: 'join', name: `Tester ${index}`, avatar: '🦊' });
  await player.waitFor((message) => message.type === 'welcome', 'jugador');

  host.send({
    type: 'start',
    mode: 'competitive',
    difficulty: 'media',
    rounds: 2,
    seconds: 10,
  });

  const state = (await host.state((s) => s.phase === 'question', 'pregunta')).state;
  host.close();
  player.close();

  return {
    category: state.category,
    text: state.question.text,
    options: state.question.options,
    ms: Date.now() - started,
  };
}

async function main() {
  const results = [];
  for (let index = 0; index < TOTAL; index += 1) {
    try {
      const result = await playOne(index + 1);
      results.push(result);
      console.log(`${index + 1}. [${result.category}] ${result.text} (${result.ms} ms)`);
    } catch (error) {
      console.log(`${index + 1}. ERROR: ${error.message}`);
    }
  }

  const seen = new Map();
  let duplicates = 0;
  for (const item of results) {
    const key = normalize(item.text);
    if (seen.has(key)) {
      duplicates += 1;
      console.log(`\nREPETIDA: "${item.text}" (ya salió como "${seen.get(key)}")`);
    } else {
      seen.set(key, item.text);
    }
  }

  console.log(`\nPreguntas: ${results.length} · distintas: ${seen.size} · repetidas: ${duplicates}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
