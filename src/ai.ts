import type { Difficulty, Env, Question } from './types';

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  facil: 'fácil, apta para niños y público general',
  media: 'media, para un público familiar',
  dificil: 'difícil, para adultos aficionados al tema',
};

const SYSTEM_PROMPT = `Eres el redactor de preguntas de RUEDA QUIZ, un concurso familiar de televisión en español.
Escribes preguntas claras, entretenidas y con una única respuesta correcta indiscutible.
Nunca inventas datos: si no estás completamente seguro de un hecho, eliges otro hecho muy conocido.
El contenido debe ser apropiado para todos los públicos y no puede ser ambiguo.
Respondes SIEMPRE con un único objeto JSON válido, sin texto adicional ni bloques de código.`;

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isUsed(text: string, used: string[]): boolean {
  const needle = normalize(text);
  return used.some((item) => normalize(item) === needle);
}

function stripOptionPrefix(option: string): string {
  return option.replace(/^\s*[A-Da-d][).:-]\s*/, '').trim();
}

/**
 * Workers AI devuelve la respuesta en formatos distintos según el modelo:
 * texto plano, `{ response: "..." }`, `{ response: { ... } }` o el formato
 * OpenAI `{ choices: [{ message: { content: "..." } }] }`. Lo unificamos.
 */
function extractRaw(result: unknown): string {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return '';

  const data = result as {
    response?: unknown;
    choices?: Array<{ message?: { content?: unknown } }>;
  };

  if (typeof data.response === 'string') return data.response;
  if (data.response && typeof data.response === 'object') {
    return JSON.stringify(data.response);
  }

  const content = data.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;

  return '';
}

function parseQuestion(raw: string, category: string, difficulty: Difficulty): Question | null {
  if (typeof raw !== 'string' || !raw) return null;

  const cleaned = raw
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }

  const text = String(data.question ?? data.pregunta ?? '').trim();
  const rawOptions = data.options ?? data.opciones ?? data.answers;
  const options = Array.isArray(rawOptions)
    ? rawOptions.map((option) => stripOptionPrefix(String(option)))
    : [];
  const correctIndex = Number(
    data.correctIndex ?? data.correcta ?? data.correct ?? data.answerIndex,
  );
  const explanation = String(
    data.explanation ?? data.explicacion ?? data.explicación ?? '',
  ).trim();

  if (text.length < 10 || text.length > 240) return null;
  if (!text.endsWith('?')) return null;
  if (options.length !== 4) return null;
  if (options.some((option) => option.length === 0 || option.length > 90)) return null;
  if (new Set(options.map(normalize)).size !== 4) return null;
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) return null;
  if (explanation.length < 10 || explanation.length > 320) return null;
  if (/todas las anteriores|ninguna de las anteriores/i.test(options.join(' '))) return null;
  if (/\b(creo que|probablemente|quizás|quizas)\b/i.test(text)) return null;

  return { text, options, correctIndex, explanation, category, difficulty };
}

/**
 * Genera una pregunta con Workers AI. Devuelve null si el modelo no está
 * disponible o si las dos respuestas no superan la validación.
 */
export async function generateQuestion(
  env: Env,
  category: string,
  difficulty: Difficulty,
  used: string[],
): Promise<Question | null> {
  const recent = used.slice(-12).map((item, index) => `${index + 1}. ${item}`).join('\n');

  const userPrompt = `Genera UNA pregunta de concurso en español sobre la categoría "${category}".
Dificultad: ${DIFFICULTY_LABEL[difficulty]}.
Reglas obligatorias:
- La pregunta debe terminar en "?".
- Exactamente 4 opciones diferentes y plausibles.
- Una sola opción correcta e inequívoca.
- La explicación debe aclarar por qué es correcta (1 o 2 frases).
- No uses "todas las anteriores" ni "ninguna de las anteriores".
- No repitas ninguna de estas preguntas ya usadas:
${recent || '(ninguna)'}

Devuelve SOLO este JSON:
{"question":"...","options":["...","...","...","..."],"correctIndex":0,"explanation":"..."}
correctIndex es el índice (0, 1, 2 o 3) de la opción correcta.`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result: unknown = await env.AI.run(MODEL, {
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content:
              attempt === 0
                ? userPrompt
                : `${userPrompt}\nATENCIÓN: tu respuesta anterior no era un JSON válido. Devuelve únicamente el objeto JSON, sin explicaciones fuera del JSON.`,
          },
        ],
        max_tokens: 600,
        temperature: 0.7,
      });

      const question = parseQuestion(extractRaw(result), category, difficulty);
      if (question && !isUsed(question.text, used)) return question;
    } catch (error) {
      console.warn('Workers AI no disponible:', error);
      break;
    }
  }

  return null;
}
