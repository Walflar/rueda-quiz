/**
 * Prueba de humo de RUEDA QUIZ.
 *
 * Arranca `npm run dev` en otra terminal y ejecuta:
 *   node tests/smoke.mjs
 *
 * Comprueba: creación de sala, anfitrión jugador, 6 invitados, rechazo del
 * octavo jugador, inicio de partida, preguntas sin filtrar la respuesta,
 * respuestas simultáneas, puntuación, reconexión y clasificación final.
 */

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';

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

  function waitFor(predicate, label, timeout = 25000) {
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
    error: (label) => waitFor((message) => message.type === 'error', label),
  };
}

async function main() {
  const health = await fetch(`${BASE}/api/health`).then((response) => response.json());
  assert(health.ok, 'El Worker no responde en /api/health');
  console.log('✅ Worker operativo');

  const created = await fetch(`${BASE}/api/games`, { method: 'POST' }).then((response) =>
    response.json(),
  );
  assert(created.code && created.hostToken, 'La creación de sala no devolvió código y token');
  console.log(`✅ Sala creada: ${created.code}`);

  const host = makeClient(wsUrl(created.code, 'host', created.hostToken));
  await host.openPromise;
  host.send({ type: 'hello' });
  await host.waitFor((message) => message.type === 'welcome', 'bienvenida del anfitrión');
  await host.state((state) => state.phase === 'lobby', 'estado inicial del anfitrión');
  console.log('✅ Anfitrión conectado');

  host.send({ type: 'hostJoin', name: 'Anfitrión', avatar: '🐼' });
  const hostPlayerState = (
    await host.state(
      (state) => state.players.length === 1 && Boolean(state.hostPlayer),
      'anfitrión como jugador',
    )
  ).state;
  assert(hostPlayerState.players[0].isHost, 'El anfitrión debe estar marcado como jugador');
  assert(hostPlayerState.hostPlayer.token, 'El anfitrión debe recibir su enlace de mando');
  console.log('✅ Anfitrión dentro como jugador');

  const players = [];
  for (let index = 0; index < 6; index += 1) {
    const client = makeClient(wsUrl(created.code, 'player'));
    await client.openPromise;
    client.send({
      type: 'join',
      name: `Jugador ${index + 1}`,
      avatar: '🦊',
    });
    const welcome = await client.waitFor(
      (message) => message.type === 'welcome',
      `bienvenida del jugador ${index + 1}`,
    );
    await client.state(
      (state) => state.players.length === index + 2,
      `lista con ${index + 2} jugadores`,
    );
    players.push({ ...client, token: welcome.token, id: welcome.playerId });
  }
  console.log('✅ 6 invitados dentro');

  const eighth = makeClient(wsUrl(created.code, 'player'));
  await eighth.openPromise;
  eighth.send({ type: 'join', name: 'Jugador 8', avatar: '🐼' });
  const eighthError = await eighth.error('rechazo del octavo jugador');
  assert(eighthError.code === 'full', 'El octavo jugador debería ser rechazado');
  eighth.close();
  console.log('✅ Octavo jugador rechazado');

  host.send({
    type: 'start',
    mode: 'competitive',
    difficulty: 'facil',
    rounds: 2,
    seconds: 10,
  });

  await host.state((state) => state.phase === 'spinning', 'inicio de la ruleta');
  const questionState = (
    await host.state((state) => state.phase === 'question', 'primera pregunta', 60000)
  ).state;
  assert(questionState.question?.options.length === 4, 'La pregunta debe tener 4 opciones');
  assert(questionState.correctIndex === null, 'La respuesta correcta no debe viajar antes de tiempo');
  assert(questionState.explanation === null, 'La explicación no debe viajar antes de tiempo');
  console.log(`   → [${questionState.category}] ${questionState.question.text}`);
  console.log('✅ Pregunta generada sin filtrar la solución');

  players.forEach((player, index) => {
    player.send({ type: 'answer', choice: index % 4 });
  });

  const reveal = (await host.state((state) => state.phase === 'reveal', 'revelado')).state;
  assert(
    Number.isInteger(reveal.correctIndex) && reveal.correctIndex >= 0 && reveal.correctIndex <= 3,
    'El índice correcto debe ser válido',
  );
  assert(reveal.explanation?.length > 0, 'Debe haber explicación en el revelado');
  assert(
    reveal.players.some((player) => player.points > 0),
    'Al menos un jugador debería puntuar',
  );
  console.log('✅ Respuestas simultáneas y puntuación correctas');

  players[0].close();
  await new Promise((resolve) => setTimeout(resolve, 250));
  const reconnected = makeClient(wsUrl(created.code, 'player', players[0].token));
  await reconnected.openPromise;
  reconnected.send({ type: 'join', token: players[0].token });
  const rejoinWelcome = await reconnected.waitFor(
    (message) => message.type === 'welcome',
    'reconexión del jugador',
  );
  assert(rejoinWelcome.playerId === players[0].id, 'La reconexión debe conservar el jugador');
  players[0] = { ...reconnected, token: players[0].token, id: players[0].id };
  console.log('✅ Reconexión con el mismo jugador');

  host.send({ type: 'next' });
  const secondQuestion = (
    await host.state(
      (state) => state.phase === 'question' && state.round === 2,
      'segunda pregunta',
      60000,
    )
  ).state;
  assert(secondQuestion.round === 2, 'La segunda ronda debe empezar');

  players.forEach((player) => player.send({ type: 'answer', choice: 0 }));
  await host.state((state) => state.phase === 'reveal' && state.round === 2, 'revelado final');

  host.send({ type: 'next' });
  const finished = (await host.state((state) => state.phase === 'finished', 'clasificación final'))
    .state;
  assert(finished.players.length === 7, 'La clasificación debe mantener a los 7 jugadores');
  console.log('✅ Clasificación final');

  players.forEach((player) => player.close());
  host.close();
  console.log('\n🎉 Prueba de humo completada sin errores');
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
