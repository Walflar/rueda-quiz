/**
 * Prueba de reinicio y variedad entre partidas.
 *
 * Juega varias partidas seguidas en la misma sala (sin que los jugadores
 * salgan), reiniciando entre ellas, y comprueba que ninguna pregunta se repite
 * en todo el historial de la sala.
 *
 * Uso:
 *   node tests/replay.mjs
 *   GAMES=4 ROUNDS=5 node tests/replay.mjs
 *   BASE_URL=https://... node tests/replay.mjs
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTs } from './load-ts.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const ROUNDS = Number(process.env.ROUNDS || 2);
const GAMES = Number(process.env.GAMES || 3);
const VALID_ROUNDS = [2, 5, 8, 10, 12];
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (!VALID_ROUNDS.includes(ROUNDS)) {
  console.error(`❌ ROUNDS=${ROUNDS} no es válido; usa uno de ${VALID_ROUNDS.join(', ')}`);
  process.exit(1);
}

const { isReused } = await loadTs(
  `export { isReused } from './src/ai';`,
  root,
);

function assert(condition, message) {
  if (!condition) throw new Error(`❌ ${message}`);
}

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
  const openPromise = new Promise((resolveOpen, rejectOpen) => {
    ws.addEventListener('open', resolveOpen, { once: true });
    ws.addEventListener('error', () => rejectOpen(new Error('No se pudo abrir el WebSocket')), {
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

  function waitFor(predicate, label, timeout = 60000) {
    const index = queue.findIndex(predicate);
    if (index !== -1) return Promise.resolve(queue.splice(index, 1)[0]);
    return new Promise((resolveWait, rejectWait) => {
      const waiter = { predicate, resolve: null };
      const timer = setTimeout(() => {
        const position = waiters.indexOf(waiter);
        if (position !== -1) waiters.splice(position, 1);
        rejectWait(new Error(`Timeout esperando ${label}`));
      }, timeout);
      waiter.resolve = (value) => {
        clearTimeout(timer);
        resolveWait(value);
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
    clear: () => {
      queue.length = 0;
    },
    state: (predicate, label, timeout) =>
      waitFor((message) => message.type === 'state' && predicate(message.state), label, timeout),
  };
}

async function playGame(host, player, label) {
  // Evita que queden mensajes de la partida anterior en la cola.
  host.clear();
  host.send({
    type: 'start',
    mode: 'competitive',
    difficulty: 'media',
    rounds: ROUNDS,
    seconds: 10,
  });

  const questions = [];
  for (let round = 1; round <= ROUNDS; round += 1) {
    const questionState = (
      await host.state(
        (state) => state.phase === 'question' && state.round === round,
        `${label}: pregunta de la ronda ${round}`,
      )
    ).state;

    const question = {
      game: label,
      round,
      category: questionState.category,
      text: questionState.question.text,
      options: questionState.question.options,
    };
    questions.push(question);

    player.send({ type: 'answer', choice: 0 });
    const reveal = (
      await host.state(
        (state) => state.phase === 'reveal' && state.round === round,
        `${label}: revelado de la ronda ${round}`,
      )
    ).state;
    question.correctIndex = reveal.correctIndex;
    question.answer = question.options[reveal.correctIndex];

    if (round < ROUNDS) host.send({ type: 'next' });
  }

  host.send({ type: 'next' });
  await host.state((state) => state.phase === 'finished', `${label}: clasificación final`);
  return questions;
}

async function main() {
  const health = await fetch(`${BASE}/api/health`).then((response) => response.json());
  assert(health.ok, 'El Worker no responde en /api/health');
  console.log(`✅ Worker operativo (${BASE})`);

  const created = await fetch(`${BASE}/api/games`, { method: 'POST' }).then((response) =>
    response.json(),
  );
  assert(created.code && created.hostToken, 'No se pudo crear la sala');
  console.log(`✅ Sala creada: ${created.code}`);

  const host = makeClient(wsUrl(created.code, 'host', created.hostToken));
  await host.openPromise;
  host.send({ type: 'hello' });
  await host.waitFor((message) => message.type === 'welcome', 'bienvenida del anfitrión');
  await host.state((state) => state.phase === 'lobby', 'lobby inicial');

  const player = makeClient(wsUrl(created.code, 'player'));
  await player.openPromise;
  player.send({ type: 'join', name: 'Replay', avatar: '🦊' });
  await player.waitFor((message) => message.type === 'welcome', 'bienvenida del jugador');
  await host.state((state) => state.players.length === 1, 'jugador dentro');

  const all = [];
  for (let game = 1; game <= GAMES; game += 1) {
    const questions = await playGame(host, player, `partida ${game}`);
    all.push(...questions);
    console.log(`✅ Partida ${game} completada (${questions.length} preguntas)`);

    if (game < GAMES) {
      host.send({ type: 'restart' });
      await host.state((state) => state.phase === 'lobby', `vuelta al lobby tras la partida ${game}`);
      console.log(`✅ Reinicio sin sacar a los jugadores (partida ${game})`);
    }
  }

  const used = [];
  let repeats = 0;

  for (const question of all) {
    const current = {
      text: question.text,
      options: question.options,
      correctIndex: question.correctIndex,
      explanation: 'Explicación de prueba.',
      category: question.category,
      difficulty: 'media',
    };
    const repeated = used.some((item) => isReused(current, [item]));
    if (repeated) {
      repeats += 1;
      console.log(`❌ REPETIDA: [${question.game} · R${question.round}] ${question.text}`);
    }
    used.push({ text: question.text, answer: question.answer });
    console.log(
      `   [${question.game} · R${question.round}] [${question.category}] ${question.text} → ${question.answer}`,
    );
  }

  assert(repeats === 0, `Se repitieron ${repeats} preguntas en ${GAMES} partidas`);
  console.log(`\n🎉 ${all.length} preguntas sin repeticiones en ${GAMES} partidas`);

  player.close();
  host.close();
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
