export type Phase =
  | 'lobby'
  | 'spinning'
  | 'loading'
  | 'question'
  | 'reveal'
  | 'finished';

export type GameMode = 'competitive' | 'cooperative';
export type Difficulty = 'facil' | 'media' | 'dificil';

export interface Player {
  id: string;
  name: string;
  avatar: string;
  token: string;
  score: number;
  connected: boolean;
  joinedAt: number;
  answer: number | null;
  answerAt: number | null;
  points: number;
  /** El anfitrión también puede jugar desde su móvil. */
  isHost: boolean;
  /** Aciertos consecutivos. */
  streak: number;
  bestStreak: number;
  correctCount: number;
  wrongCount: number;
  /** Mejor tiempo de respuesta correcta, en milisegundos. */
  fastestMs: number | null;
}

export interface Question {
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  category: string;
  difficulty: Difficulty;
}

export interface RoomState {
  code: string;
  hostToken: string;
  createdAt: number;
  phase: Phase;
  mode: GameMode;
  difficulty: Difficulty;
  round: number;
  totalRounds: number;
  secondsPerQuestion: number;
  players: Player[];
  /** Jugador reservado para el anfitrión, si ha elegido jugar. */
  hostPlayerId: string | null;
  category: string | null;
  wheelIndex: number;
  spinEndsAt: number | null;
  roundEndsAt: number | null;
  question: Question | null;
  usedQuestions: string[];
  /** Respuesta correcta de cada pregunta de usedQuestions (mismo índice). */
  usedAnswers: string[];
  /** Preguntas pregeneradas para las próximas rondas. */
  questionPool?: Question[];
  teamScore: number;
}

export interface Env {
  GAME_ROOM: DurableObjectNamespace;
  AI: Ai;
  /** Opcional: historial global de preguntas para evitar repeticiones entre partidas. */
  DB?: D1Database;
}
