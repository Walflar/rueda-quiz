import { DurableObject } from 'cloudflare:workers';
import type {
  Difficulty,
  Env,
  GameMode,
  Player,
  Question,
  RoomState,
} from './types';
import { CATEGORIES } from './categories';
import { generateQuestion, isReused, normalize, questionFingerprint, fingerprintText } from './ai';
import type { UsedQuestion } from './ai';
import { SEED_QUESTIONS } from './seed';
import { randomOf } from './topics';

const MAX_PLAYERS = 7;
const AVATARS = ['🦊', '🐼', '🐸', '🦁', '🐙', '🦄', '🐯', '🐨', '🐵', '🦉', '🐳', '🐝'];
const VALID_ROUNDS = [2, 5, 8, 10, 12];
const VALID_SECONDS = [10, 15, 20, 30];
const SPIN_MS = 4800;
const VALID_DIFFICULTIES: Difficulty[] = ['facil', 'media', 'dificil'];
/** Cuántas preguntas se dejan pregeneradas para las próximas rondas. */
const POOL_TARGET = 4;
/** Cuántas preguntas del historial global se tienen en cuenta al deduplicar. */
const HISTORY_LIMIT = 2000;

interface SocketAttachment {
  role: 'host' | 'player';
  playerId?: string;
  token?: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function cleanName(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[^\p{L}\p{N} _.-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14);
}

function cleanAvatar(raw: unknown): string {
  const avatar = String(raw ?? '');
  if (AVATARS.includes(avatar)) return avatar;
  return AVATARS[Math.floor(Math.random() * AVATARS.length)] ?? '🦊';
}

/** Multiplicador por aciertos consecutivos: x2 desde 3, x3 desde 4 y x4 desde 5. */
function streakMultiplier(streak: number): number {
  if (streak >= 5) return 4;
  if (streak >= 4) return 3;
  if (streak >= 3) return 2;
  return 1;
}

function makePlayer(name: string, avatar: string, isHost = false): Player {
  return {
    id: crypto.randomUUID(),
    name,
    avatar,
    token: randomToken(),
    score: 0,
    connected: true,
    joinedAt: Date.now(),
    answer: null,
    answerAt: null,
    points: 0,
    isHost,
    streak: 0,
    bestStreak: 0,
    correctCount: 0,
    wrongCount: 0,
    fastestMs: null,
  };
}

function hostPlayerInfo(player: Player): Record<string, unknown> {
  return {
    id: player.id,
    name: player.name,
    avatar: player.avatar,
    token: player.token,
    connected: player.connected,
  };
}

export class GameRoom extends DurableObject<Env> {
  private state: RoomState | null = null;
  private historyReady = false;
  private questionPromise: Promise<Question> | null = null;
  private poolPromise: Promise<void> | null = null;
  private poolGeneration = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>('state')) ?? null;
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/init') {
      return this.init(url);
    }
    if (url.pathname === '/info') {
      if (!this.state) return json({ exists: false }, 404);
      return json({
        exists: true,
        phase: this.state.phase,
        players: this.state.players.length,
      });
    }
    if (url.pathname.endsWith('/ws')) {
      return this.upgrade(request);
    }
    return new Response('No encontrado', { status: 404 });
  }

  // ---------------------------------------------------------------------------
  // Ciclo de vida de la sala
  // ---------------------------------------------------------------------------

  private async init(url: URL): Promise<Response> {
    if (this.state) return json({ error: 'La sala ya existe' }, 409);

    const code = (url.searchParams.get('code') ?? '').toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      return json({ error: 'Código de sala no válido' }, 400);
    }

    this.state = {
      code,
      hostToken: randomToken(),
      createdAt: Date.now(),
      phase: 'lobby',
      mode: 'competitive',
      difficulty: 'media',
      round: 0,
      totalRounds: 8,
      secondsPerQuestion: 20,
      players: [],
      hostPlayerId: null,
      category: null,
      wheelIndex: 0,
      spinEndsAt: null,
      roundEndsAt: null,
      question: null,
      usedQuestions: [],
      usedAnswers: [],
      questionPool: [],
      teamScore: 0,
    };

    await this.save();
    return json({ code, hostToken: this.state.hostToken });
  }

  private async upgrade(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Se esperaba una conexión WebSocket', { status: 426 });
    }
    if (!this.state) {
      return new Response('Sala no encontrada', { status: 404 });
    }

    const role = url.searchParams.get('role') === 'host' ? 'host' : 'player';
    const token = url.searchParams.get('token') ?? '';

    if (role === 'host' && token !== this.state.hostToken) {
      return new Response('No autorizado', { status: 403 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role, token } satisfies SocketAttachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (!this.state || typeof message !== 'string') return;

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }

    const attachment = (ws.deserializeAttachment() ?? {}) as SocketAttachment;

    try {
      switch (data.type) {
        case 'hello':
          await this.onHello(ws, attachment);
          break;
        case 'join':
          await this.onJoin(ws, attachment, data);
          break;
        case 'hostJoin':
          await this.onHostJoin(ws, attachment, data);
          break;
        case 'hostLeave':
          await this.onHostLeave(ws, attachment);
          break;
        case 'start':
          await this.onStart(ws, attachment, data);
          break;
        case 'answer':
          await this.onAnswer(ws, attachment, data);
          break;
        case 'next':
          await this.onNext(ws, attachment);
          break;
        case 'restart':
          await this.onRestart(ws, attachment);
          break;
        case 'kick':
          await this.onKick(ws, attachment, data);
          break;
        case 'leave':
          await this.onLeave(ws, attachment);
          break;
        case 'ping':
          this.send(ws, { type: 'pong', now: Date.now() });
          break;
      }
    } catch (error) {
      console.error('Error procesando mensaje:', error);
      this.send(ws, { type: 'error', message: 'Ha ocurrido un error en la sala' });
    }
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    await this.markDisconnected(ws);
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error('WebSocket error:', error);
    await this.markDisconnected(ws);
  }

  async alarm(): Promise<void> {
    const state = this.state;
    if (!state) return;

    const now = Date.now();

    if (state.phase === 'spinning' && state.spinEndsAt) {
      if (now < state.spinEndsAt - 100) {
        await this.ctx.storage.setAlarm(state.spinEndsAt);
        return;
      }

      state.phase = 'loading';
      state.spinEndsAt = null;
      await this.save();
      this.broadcast();

      // La pregunta se genera mientras la ruleta gira: a estas alturas suele
      // estar lista y la espera real es casi nula.
      const pending = this.questionPromise;
      this.questionPromise = null;
      const question = pending
        ? await pending.catch(() => this.pickQuestion())
        : await this.pickQuestion();
      state.question = question;
      state.phase = 'question';
      state.roundEndsAt = Date.now() + state.secondsPerQuestion * 1000;

      await this.save();
      await this.ctx.storage.setAlarm(state.roundEndsAt);
      this.broadcast();
      return;
    }

    if (state.phase === 'question' && state.roundEndsAt) {
      if (now < state.roundEndsAt - 100) {
        await this.ctx.storage.setAlarm(state.roundEndsAt);
        return;
      }
      await this.finalizeRound();
    }
  }

  // ---------------------------------------------------------------------------
  // Acciones
  // ---------------------------------------------------------------------------

  private async onHello(ws: WebSocket, attachment: SocketAttachment): Promise<void> {
    if (attachment.role !== 'host') return;
    this.send(ws, { type: 'welcome', role: 'host', code: this.state!.code });
    this.sendState(ws, attachment);
  }

  private async onJoin(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): Promise<void> {
    const state = this.state!;
    if (attachment.role !== 'player') {
      this.send(ws, { type: 'error', message: 'Rol no válido' });
      return;
    }

    const token = String(data.token ?? attachment.token ?? '');
    let player = token ? state.players.find((item) => item.token === token) : undefined;

    // Un token que ya no existe (mando caducado o jugador expulsado) no debe
    // crear un jugador nuevo: se pide volver a entrar con el código.
    if (token && !player) {
      this.send(ws, {
        type: 'error',
        code: 'session',
        message: 'Tu enlace de mando ya no es válido. Vuelve a entrar con el código de la sala.',
      });
      return;
    }

    if (!player) {
      if (state.phase !== 'lobby') {
        this.send(ws, {
          type: 'error',
          code: 'started',
          message: 'La partida ya ha comenzado. Pide al anfitrión que vuelva a la sala de espera.',
        });
        return;
      }
      if (state.players.length >= MAX_PLAYERS) {
        this.send(ws, {
          type: 'error',
          code: 'full',
          message: 'La sala está completa: el máximo es 7 jugadores.',
        });
        return;
      }

      const name = cleanName(data.name);
      if (name.length < 2) {
        this.send(ws, {
          type: 'error',
          code: 'name',
          message: 'Escribe un nombre de al menos 2 caracteres.',
        });
        return;
      }
      if (state.players.some((item) => normalize(item.name) === normalize(name))) {
        this.send(ws, {
          type: 'error',
          code: 'name',
          message: 'Ese nombre ya está en uso. Prueba con otro.',
        });
        return;
      }

      player = makePlayer(name, cleanAvatar(data.avatar));
      state.players.push(player);
    } else {
      player.connected = true;
    }

    ws.serializeAttachment({
      role: 'player',
      playerId: player.id,
      token: player.token,
    } satisfies SocketAttachment);

    await this.save();
    this.send(ws, {
      type: 'welcome',
      role: 'player',
      code: state.code,
      playerId: player.id,
      token: player.token,
      name: player.name,
      avatar: player.avatar,
    });
    this.broadcast();
  }

  /** El anfitrión se reserva un sitio para jugar desde su móvil. */
  private async onHostJoin(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): Promise<void> {
    if (attachment.role !== 'host') {
      this.send(ws, { type: 'error', message: 'Solo el anfitrión puede usar esta opción' });
      return;
    }

    const state = this.state!;
    if (state.phase !== 'lobby') {
      this.send(ws, {
        type: 'error',
        message: 'Solo puedes unirte como jugador en la sala de espera',
      });
      return;
    }

    const existing = state.hostPlayerId
      ? state.players.find((item) => item.id === state.hostPlayerId)
      : undefined;
    if (existing) {
      this.send(ws, { type: 'hostPlayer', player: hostPlayerInfo(existing) });
      this.sendState(ws, attachment);
      return;
    }

    if (state.players.length >= MAX_PLAYERS) {
      this.send(ws, {
        type: 'error',
        code: 'full',
        message: 'La sala está completa: el máximo es 7 jugadores.',
      });
      return;
    }

    const name = cleanName(data.name);
    if (name.length < 2) {
      this.send(ws, {
        type: 'error',
        code: 'name',
        message: 'Escribe un nombre de al menos 2 caracteres.',
      });
      return;
    }
    if (state.players.some((item) => normalize(item.name) === normalize(name))) {
      this.send(ws, {
        type: 'error',
        code: 'name',
        message: 'Ese nombre ya está en uso. Prueba con otro.',
      });
      return;
    }

    const player = makePlayer(name, cleanAvatar(data.avatar), true);
    // El mando aún no está abierto: no cuenta como jugador activo hasta que
    // su móvil se conecte con el enlace.
    player.connected = false;
    state.players.push(player);
    state.hostPlayerId = player.id;

    await this.save();
    this.broadcast();
  }

  /** El anfitrión deja de jugar y libera su sitio. */
  private async onHostLeave(ws: WebSocket, attachment: SocketAttachment): Promise<void> {
    if (attachment.role !== 'host') return;
    const state = this.state!;
    if (state.phase !== 'lobby' || !state.hostPlayerId) return;

    const playerId = state.hostPlayerId;
    state.players = state.players.filter((item) => item.id !== playerId);
    state.hostPlayerId = null;

    for (const socket of this.ctx.getWebSockets()) {
      const socketAttachment = (socket.deserializeAttachment() ?? {}) as SocketAttachment;
      if (socketAttachment.playerId === playerId) {
        try {
          socket.close(4001, 'El anfitrión ha dejado de jugar');
        } catch {
          // El socket ya podía estar cerrado.
        }
      }
    }

    await this.save();
    this.broadcast();
  }

  private async onStart(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): Promise<void> {
    if (attachment.role !== 'host') {
      this.send(ws, { type: 'error', message: 'Solo el anfitrión puede empezar la partida' });
      return;
    }

    const state = this.state!;
    if (state.phase !== 'lobby') return;
    if (state.players.length < 1) {
      this.send(ws, { type: 'error', message: 'Necesitas al menos un jugador para empezar' });
      return;
    }

    const mode: GameMode = data.mode === 'cooperative' ? 'cooperative' : 'competitive';
    const difficulty = VALID_DIFFICULTIES.includes(data.difficulty as Difficulty)
      ? (data.difficulty as Difficulty)
      : 'media';
    const rounds = Number(data.rounds);
    const seconds = Number(data.seconds);

    state.mode = mode;
    state.difficulty = difficulty;
    state.totalRounds = VALID_ROUNDS.includes(rounds) ? rounds : 8;
    state.secondsPerQuestion = VALID_SECONDS.includes(seconds) ? seconds : 20;
    state.round = 0;
    state.teamScore = 0;
    state.usedQuestions = [];
    state.usedAnswers = [];
    state.questionPool = [];
    this.poolGeneration += 1;
    for (const player of state.players) {
      player.score = 0;
      player.points = 0;
      player.answer = null;
      player.answerAt = null;
      player.streak = 0;
      player.bestStreak = 0;
      player.correctCount = 0;
      player.wrongCount = 0;
      player.fastestMs = null;
    }

    await this.startRound();
    this.ctx.waitUntil(this.fillPool(this.poolGeneration));
  }

  private async onAnswer(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): Promise<void> {
    const state = this.state!;
    if (attachment.role !== 'player' || !attachment.playerId) return;

    if (state.phase !== 'question' || !state.question) {
      this.send(ws, { type: 'error', message: 'Ahora no se puede responder' });
      return;
    }

    const player = state.players.find((item) => item.id === attachment.playerId);
    if (!player) return;
    if (player.answer !== null) {
      this.send(ws, { type: 'error', message: 'Ya has enviado tu respuesta' });
      return;
    }
    if (state.roundEndsAt && Date.now() >= state.roundEndsAt) {
      this.send(ws, { type: 'error', message: 'Se ha acabado el tiempo' });
      return;
    }

    const choice = Number(data.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice > 3) return;

    player.answer = choice;
    player.answerAt = Date.now();

    await this.save();
    this.broadcast();

    const active = state.players.filter((item) => item.connected);
    if (active.length > 0 && active.every((item) => item.answer !== null)) {
      await this.finalizeRound();
    }
  }

  private async onNext(ws: WebSocket, attachment: SocketAttachment): Promise<void> {
    if (attachment.role !== 'host') return;
    const state = this.state!;
    if (state.phase !== 'reveal') return;

    if (state.round >= state.totalRounds) {
      state.phase = 'finished';
      await this.save();
      this.broadcast();
      return;
    }

    await this.startRound();
  }

  private async onRestart(ws: WebSocket, attachment: SocketAttachment): Promise<void> {
    if (attachment.role !== 'host') return;
    const state = this.state!;

    state.phase = 'lobby';
    state.round = 0;
    state.question = null;
    state.category = null;
    state.roundEndsAt = null;
    state.spinEndsAt = null;
    state.teamScore = 0;
    state.usedQuestions = [];
    state.usedAnswers = [];
    state.questionPool = [];
    this.poolGeneration += 1;
    this.questionPromise = null;
    for (const player of state.players) {
      player.score = 0;
      player.points = 0;
      player.answer = null;
      player.answerAt = null;
      player.streak = 0;
      player.bestStreak = 0;
      player.correctCount = 0;
      player.wrongCount = 0;
      player.fastestMs = null;
    }

    await this.save();
    await this.ctx.storage.deleteAlarm();
    this.broadcast();
  }

  private async onKick(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): Promise<void> {
    if (attachment.role !== 'host') return;
    const state = this.state!;
    if (state.phase !== 'lobby') {
      this.send(ws, { type: 'error', message: 'Solo puedes expulsar jugadores en la sala de espera' });
      return;
    }

    const playerId = String(data.playerId ?? '');
    const index = state.players.findIndex((item) => item.id === playerId);
    if (index === -1) return;

    state.players.splice(index, 1);
    if (state.hostPlayerId === playerId) state.hostPlayerId = null;

    for (const socket of this.ctx.getWebSockets()) {
      const socketAttachment = (socket.deserializeAttachment() ?? {}) as SocketAttachment;
      if (socketAttachment.playerId === playerId) {
        try {
          socket.close(4001, 'Expulsado de la sala');
        } catch {
          // El socket ya podía estar cerrado.
        }
      }
    }

    await this.save();
    this.broadcast();
  }

  private async onLeave(ws: WebSocket, attachment: SocketAttachment): Promise<void> {
    const state = this.state!;
    if (attachment.role === 'player' && attachment.playerId && state.phase === 'lobby') {
      if (state.hostPlayerId === attachment.playerId) state.hostPlayerId = null;
      state.players = state.players.filter((item) => item.id !== attachment.playerId);
      await this.save();
      this.broadcast();
    }
    try {
      ws.close(1000, 'Hasta luego');
    } catch {
      // Socket ya cerrado.
    }
  }

  // ---------------------------------------------------------------------------
  // Motor de ronda
  // ---------------------------------------------------------------------------

  private async startRound(): Promise<void> {
    const state = this.state!;
    state.round += 1;

    const index = Math.floor(Math.random() * CATEGORIES.length);
    state.wheelIndex = index;
    state.category = CATEGORIES[index]!.name;
    state.phase = 'spinning';
    state.question = null;
    state.spinEndsAt = Date.now() + SPIN_MS;
    state.roundEndsAt = null;
    for (const player of state.players) {
      player.answer = null;
      player.answerAt = null;
      player.points = 0;
    }

    await this.save();
    await this.ctx.storage.setAlarm(state.spinEndsAt);
    this.broadcast();

    // Genera la pregunta en paralelo al giro de la ruleta.
    this.questionPromise = this.pickQuestion();
    this.ctx.waitUntil(this.fillPool(this.poolGeneration));
  }

  /**
   * Historial global de preguntas en D1. Si el binding no está configurado,
   * la partida sigue funcionando con la antirrepetición de la propia sala.
   */
  private async ensureHistory(): Promise<void> {
    if (this.historyReady || !this.env.DB) return;
    await this.env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS asked_questions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        text TEXT NOT NULL,
        answer TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL,
        difficulty TEXT NOT NULL,
        fingerprint TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'ai',
        created_at INTEGER NOT NULL
      )`,
    ).run();
    // Bases creadas con versiones anteriores: añadimos las columnas nuevas.
    for (const statement of [
      "ALTER TABLE asked_questions ADD COLUMN answer TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE asked_questions ADD COLUMN fingerprint TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE asked_questions ADD COLUMN source TEXT NOT NULL DEFAULT 'ai'",
    ]) {
      try {
        await this.env.DB.prepare(statement).run();
      } catch {
        // La columna ya existe.
      }
    }
    this.historyReady = true;
  }

  private async globalHistory(): Promise<UsedQuestion[]> {
    if (!this.env.DB) return [];
    try {
      await this.ensureHistory();
      const rows = await this.env.DB.prepare(
        `SELECT text, answer, fingerprint FROM asked_questions
         ORDER BY id DESC LIMIT ${HISTORY_LIMIT}`,
      ).all<{ text: string; answer: string; fingerprint: string }>();
      return (rows.results ?? []).map((row) => ({
        text: row.text,
        answer: row.answer,
        fingerprint: row.fingerprint || undefined,
      }));
    } catch (error) {
      console.warn('Historial D1 no disponible:', error);
      return [];
    }
  }

  /** Memoria combinada: historial global de D1 + preguntas de esta partida. */
  private async buildUsedList(): Promise<UsedQuestion[]> {
    const state = this.state!;
    state.usedAnswers ??= [];
    const merged = new Map<string, UsedQuestion>();

    for (const item of await this.globalHistory()) {
      merged.set(normalize(item.text), item);
    }
    state.usedQuestions.forEach((text, index) => {
      const answer = state.usedAnswers[index] ?? '';
      merged.set(normalize(text), {
        text,
        answer,
        fingerprint: fingerprintText(text, answer),
      });
    });

    return [...merged.values()];
  }

  private recordUsed(question: Question): void {
    const state = this.state!;
    state.usedQuestions.push(question.text);
    state.usedAnswers.push(question.options[question.correctIndex] ?? '');
    if (state.usedQuestions.length > 120) {
      const excess = state.usedQuestions.length - 120;
      state.usedQuestions.splice(0, excess);
      state.usedAnswers.splice(0, excess);
    }
  }

  private async rememberQuestion(
    question: Question,
    source: 'ai' | 'seed' | 'pool',
    fingerprint: string,
  ): Promise<void> {
    if (!this.env.DB) return;
    try {
      await this.ensureHistory();
      await this.env.DB.prepare(
        `INSERT INTO asked_questions
           (text, answer, category, difficulty, fingerprint, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          question.text,
          question.options[question.correctIndex] ?? '',
          question.category,
          question.difficulty,
          fingerprint,
          source,
          Date.now(),
        )
        .run();

      // Limpieza ocasional para que la tabla no crezca sin límite.
      if (Math.random() < 0.05) {
        await this.env.DB.prepare(
          `DELETE FROM asked_questions
           WHERE id NOT IN (SELECT id FROM asked_questions ORDER BY id DESC LIMIT 5000)`,
        ).run();
      }
    } catch (error) {
      console.warn('No se pudo guardar la pregunta en D1:', error);
    }
  }

  /**
   * Saca del colchón una pregunta de la categoría actual. Si ya está usada
   * (por una carrera con otra generación), se descarta.
   */
  private async takePooledQuestion(category: string): Promise<Question | null> {
    const state = this.state!;
    state.questionPool ??= [];
    const index = state.questionPool.findIndex((item) => item.category === category);
    if (index === -1) return null;

    const [candidate] = state.questionPool.splice(index, 1);
    const used = await this.buildUsedList();
    await this.save();
    if (!candidate || isReused(candidate, used)) return null;
    return candidate;
  }

  /**
   * Elige una pregunta del banco de emergencia. Si la categoría se ha agotado,
   * usa la que hace más tiempo que no sale para no repetir la última.
   */
  private pickSeedQuestion(category: string, used: UsedQuestion[]): Question {
    const state = this.state!;
    const categorySeeds = SEED_QUESTIONS.filter((item) => item.category === category);
    const fresh = categorySeeds.filter((item) => !isReused(item, used));

    if (fresh.length) {
      return {
        ...fresh[Math.floor(Math.random() * fresh.length)]!,
        difficulty: state.difficulty,
      };
    }

    // El historial llega de D1 de más reciente a más antiguo, así que un
    // índice mayor significa que la pregunta se usó hace más tiempo.
    const lastUsed = new Map<string, number>();
    used.forEach((item, index) => lastUsed.set(normalize(item.text), index));
    const ordered = [...categorySeeds].sort(
      (a, b) =>
        (lastUsed.get(normalize(b.text)) ?? Number.MAX_SAFE_INTEGER) -
        (lastUsed.get(normalize(a.text)) ?? Number.MAX_SAFE_INTEGER),
    );
    const base = ordered[0] ?? SEED_QUESTIONS[0]!;
    console.warn('Banco de emergencia agotado en la categoría:', category, '-', base.text);
    return { ...base, difficulty: state.difficulty };
  }

  private async pickQuestion(): Promise<Question> {
    const state = this.state!;
    const category = state.category ?? CATEGORIES[0]!.name;
    state.usedAnswers ??= [];
    state.questionPool ??= [];

    // 1. Si hay una pregunta pregenerada para esta categoría, se usa.
    const pooled = await this.takePooledQuestion(category);
    if (pooled) {
      this.recordUsed(pooled);
      await this.rememberQuestion(pooled, 'pool', questionFingerprint(pooled));
      this.ctx.waitUntil(this.fillPool(this.poolGeneration));
      return pooled;
    }

    const used = await this.buildUsedList();

    // El banco de emergencia también contiene preguntas archiconocidas: la IA
    // no debe generarlas, para que las partidas se sientan nuevas.
    const canonical = SEED_QUESTIONS.filter((item) => item.category === category).map((item) => ({
      text: item.text,
      answer: item.options[item.correctIndex] ?? '',
      fingerprint: questionFingerprint(item),
    }));

    let question: Question | null = null;
    let source: 'ai' | 'seed' = 'ai';
    try {
      question = await generateQuestion(this.env, category, state.difficulty, [
        ...used,
        ...canonical,
      ]);
    } catch (error) {
      console.warn('No se pudo usar Workers AI:', error);
    }

    if (!question) {
      source = 'seed';
      question = this.pickSeedQuestion(category, used);
      console.warn('Usando pregunta de emergencia:', category, '-', question.text);
    }

    // Seguridad final: si la IA devolvió algo que ya está en el historial,
    // se sustituye por una semilla fresca. El banco de emergencia ya eligió
    // lo mejor posible, así que no se vuelve a comprobar.
    if (source === 'ai' && isReused(question, used)) {
      source = 'seed';
      question = this.pickSeedQuestion(category, used);
      console.warn('Pregunta repetida descartada; usando banco de emergencia:', question.text);
    }

    this.recordUsed(question);
    await this.rememberQuestion(question, source, questionFingerprint(question));
    return question;
  }

  /**
   * Rellena el colchón de preguntas en segundo plano. No bloquea la partida:
   * si la IA falla, se deja de rellenar y la ronda seguirá usando el banco de
   * emergencia.
   */
  private async fillPool(generation: number): Promise<void> {
    if (this.poolPromise) return this.poolPromise;
    const state = this.state;
    if (!state || state.phase === 'lobby' || state.phase === 'finished' || !this.env.AI) {
      return;
    }
    state.questionPool ??= [];

    const run = (async () => {
      try {
        // El historial se lee una sola vez; el colchón de esta sala se añade
        // encima en cada vuelta.
        const baseUsed = await this.buildUsedList();
        let guard = 0;
        while (
          generation === this.poolGeneration &&
          state.questionPool!.length < POOL_TARGET &&
          guard < POOL_TARGET * 2
        ) {
          guard += 1;
          const missing = CATEGORIES.filter(
            (category) => !state.questionPool!.some((item) => item.category === category.name),
          );
          const category = missing.length ? randomOf(missing).name : randomOf(CATEGORIES).name;

          const poolUsed: UsedQuestion[] = state.questionPool!.map((item) => ({
            text: item.text,
            answer: item.options[item.correctIndex] ?? '',
            fingerprint: questionFingerprint(item),
          }));
          const withPool = [...baseUsed, ...poolUsed];
          const canonical = SEED_QUESTIONS.filter((item) => item.category === category).map(
            (item) => ({
              text: item.text,
              answer: item.options[item.correctIndex] ?? '',
              fingerprint: questionFingerprint(item),
            }),
          );

          let question: Question | null = null;
          try {
            question = await generateQuestion(this.env, category, state.difficulty, [
              ...withPool,
              ...canonical,
            ]);
          } catch (error) {
            console.warn('No se pudo pregenerar una pregunta:', error);
          }

          if (!question) break;
          if (generation !== this.poolGeneration) break;
          if (isReused(question, withPool)) continue;

          state.questionPool!.push(question);
          await this.save();
        }
      } catch (error) {
        console.warn('No se pudo rellenar el colchón de preguntas:', error);
      }
    })();

    this.poolPromise = run.finally(() => {
      this.poolPromise = null;
    });
    return this.poolPromise;
  }

  private async finalizeRound(): Promise<void> {
    const state = this.state!;
    if (state.phase !== 'question' || !state.question) return;

    state.phase = 'reveal';

    const totalMs = state.secondsPerQuestion * 1000;
    const remaining = state.roundEndsAt
      ? Math.max(0, state.roundEndsAt - Date.now())
      : 0;
    const roundStart = state.roundEndsAt ? state.roundEndsAt - totalMs : Date.now();

    for (const player of state.players) {
      player.streak ??= 0;
      player.bestStreak ??= 0;
      player.correctCount ??= 0;
      player.wrongCount ??= 0;
      player.fastestMs ??= null;
      player.points = 0;

      const correct =
        player.answer !== null && player.answer === state.question.correctIndex;

      if (correct) {
        const speedBonus = Math.round(50 * (remaining / totalMs));
        const basePoints = 100 + Math.max(0, Math.min(50, speedBonus));
        player.streak += 1;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        const multiplier = streakMultiplier(player.streak);
        player.points = Math.round(basePoints * multiplier);
        player.score += player.points;
        player.correctCount += 1;

        const responseMs = Math.max(0, (player.answerAt ?? Date.now()) - roundStart);
        player.fastestMs =
          player.fastestMs === null ? responseMs : Math.min(player.fastestMs, responseMs);
      } else {
        player.streak = 0;
        if (player.answer !== null) player.wrongCount += 1;
      }
    }

    if (state.mode === 'cooperative') {
      state.teamScore += state.players.reduce((total, player) => total + player.points, 0);
    }

    state.roundEndsAt = null;
    await this.save();
    this.broadcast();
  }

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------

  private async save(): Promise<void> {
    if (this.state) {
      await this.ctx.storage.put('state', this.state);
    }
  }

  private async markDisconnected(ws: WebSocket): Promise<void> {
    const state = this.state;
    if (!state) return;
    const attachment = (ws.deserializeAttachment() ?? {}) as SocketAttachment;
    if (attachment.role !== 'player' || !attachment.playerId) return;

    // Si el jugador sigue con otra pestaña o mando abierto, no está desconectado.
    const stillConnected = this.ctx.getWebSockets().some((socket) => {
      if (socket === ws || socket.readyState !== 1) return false;
      const other = (socket.deserializeAttachment() ?? {}) as SocketAttachment;
      return other.role === 'player' && other.playerId === attachment.playerId;
    });
    if (stillConnected) return;

    const player = state.players.find((item) => item.id === attachment.playerId);
    if (!player) return;

    player.connected = false;
    await this.save();
    this.broadcast();
  }

  private send(ws: WebSocket, data: unknown): void {
    try {
      ws.send(JSON.stringify(data));
    } catch {
      // El socket puede haberse cerrado entre medias.
    }
  }

  private sendState(ws: WebSocket, attachment: SocketAttachment): void {
    this.send(ws, { type: 'state', state: this.publicState(attachment) });
  }

  private broadcast(): void {
    if (!this.state) return;
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = (ws.deserializeAttachment() ?? {}) as SocketAttachment;
      this.sendState(ws, attachment);
    }
  }

  private publicState(attachment: SocketAttachment): Record<string, unknown> {
    const state = this.state!;
    const reveal = state.phase === 'reveal' || state.phase === 'finished';

    const base: Record<string, unknown> = {
      code: state.code,
      phase: state.phase,
      round: state.round,
      totalRounds: state.totalRounds,
      mode: state.mode,
      difficulty: state.difficulty,
      secondsPerQuestion: state.secondsPerQuestion,
      category: state.category,
      wheelIndex: state.wheelIndex,
      spinEndsAt: state.spinEndsAt,
      roundEndsAt: state.roundEndsAt,
      serverNow: Date.now(),
      teamScore: state.teamScore,
      players: state.players.map((player) => ({
        id: player.id,
        name: player.name,
        avatar: player.avatar,
        score: player.score,
        connected: player.connected,
        answered: player.answer !== null,
        points: reveal ? player.points : 0,
        isHost: Boolean(player.isHost),
        streak: player.streak ?? 0,
        bestStreak: player.bestStreak ?? 0,
        correctCount: player.correctCount ?? 0,
        wrongCount: player.wrongCount ?? 0,
        fastestMs: player.fastestMs ?? null,
        multiplier: streakMultiplier(player.streak ?? 0),
        nextMultiplier: streakMultiplier((player.streak ?? 0) + 1),
      })),
      question: state.question
        ? { text: state.question.text, options: state.question.options }
        : null,
      correctIndex: reveal ? state.question?.correctIndex ?? null : null,
      explanation: reveal ? state.question?.explanation ?? null : null,
      answers: reveal
        ? Object.fromEntries(
            state.players
              .filter((player) => player.answer !== null)
              .map((player) => [player.id, player.answer]),
          )
        : null,
    };

    if (attachment.role === 'host') {
      const hostPlayer = state.hostPlayerId
        ? state.players.find((player) => player.id === state.hostPlayerId)
        : null;
      base.hostPlayer = hostPlayer ? hostPlayerInfo(hostPlayer) : null;
    }

    if (attachment.role === 'player' && attachment.playerId) {
      const me = state.players.find((player) => player.id === attachment.playerId);
      base.you = me
        ? {
            id: me.id,
            name: me.name,
            avatar: me.avatar,
            score: me.score,
            answer: me.answer,
            points: reveal ? me.points : 0,
            correct:
              reveal && me.answer !== null && me.answer === state.question?.correctIndex,
            isHost: Boolean(me.isHost),
            streak: me.streak ?? 0,
            bestStreak: me.bestStreak ?? 0,
            correctCount: me.correctCount ?? 0,
            wrongCount: me.wrongCount ?? 0,
            fastestMs: me.fastestMs ?? null,
            multiplier: streakMultiplier(me.streak ?? 0),
            nextMultiplier: streakMultiplier((me.streak ?? 0) + 1),
          }
        : null;
    }

    return base;
  }
}
