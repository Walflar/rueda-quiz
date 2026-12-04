import type { Difficulty, Env, Question } from './types';
import { ANGLES, CATEGORY_GUIDE, FORMS, SUBTOPICS, randomOf } from './topics';

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  facil: 'fácil, apta para niños y público general',
  media: 'media, para un público familiar',
  dificil: 'difícil, para adultos aficionados al tema',
};

const SYSTEM_PROMPT = `Eres el redactor de preguntas de RUEDA QUIZ, un concurso familiar de televisión en español.
Escribes preguntas claras, entretenidas y con una única respuesta correcta indiscutible.
Todas tus preguntas se basan en hechos comprobables y ampliamente documentados.
Nunca inventas datos, cifras, fechas, nombres ni récords: si no estás completamente seguro de un hecho, eliges otro hecho conocido.
No haces preguntas ambiguas, de opinión, de listas ordenadas ni sobre detalles oscuros o de nicho.
El contenido debe ser apropiado para todos los públicos.
Buscas hechos muy conocidos y variados: la originalidad viene de cambiar de hecho y de enfoque, no de buscar rarezas.
Respondes SIEMPRE con un único objeto JSON válido, sin texto adicional ni bloques de código.`;

const STOPWORDS = new Set([
  'de',
  'la',
  'el',
  'en',
  'que',
  'y',
  'un',
  'una',
  'los',
  'las',
  'del',
  'al',
  'es',
  'son',
  'por',
  'con',
  'para',
  'se',
  'su',
  'the',
  'of',
]);

export interface UsedQuestion {
  text: string;
  answer?: string;
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokens(text: string): Set<string> {
  return new Set(
    normalize(text)
      .split(' ')
      .filter((word) => word.length > 2 && !STOPWORDS.has(word)),
  );
}

/** Parecido entre dos enunciados (Jaccard sobre palabras significativas). */
function similarity(a: string, b: string): number {
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return 0;

  let shared = 0;
  for (const word of left) {
    if (right.has(word)) shared += 1;
  }
  return shared / (left.size + right.size - shared);
}

/**
 * Clave de una respuesta correcta. Las respuestas muy cortas o puramente
 * numéricas ("6", "11") se ignoran para no bloquear preguntas legítimas.
 */
function answerKey(answer: string): string | null {
  const key = normalize(answer);
  if (key.length < 4) return null;
  return key;
}

/** ¿La pregunta repite un hecho ya usado (mismo enunciado o misma respuesta)? */
export function isReused(question: Question, used: UsedQuestion[]): boolean {
  const text = normalize(question.text);
  const answer = answerKey(question.options[question.correctIndex] ?? '');

  return used.some((item) => {
    if (normalize(item.text) === text) return true;

    const previousAnswer = answerKey(item.answer ?? '');
    if (answer && previousAnswer && answer === previousAnswer) return true;

    return similarity(item.text, question.text) >= 0.82;
  });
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

  if (text.length < 10 || text.length > 200) return null;
  if (!text.endsWith('?')) return null;
  if (
    /en qué orden|creencia(?:s)? (?:común|popular)|se cree que|considerando que|teniendo en cuenta|en qué aspecto|qué relación/i.test(
      text,
    )
  ) {
    return null;
  }
  if (
    /se estima|aproximadamente|alrededor de|primera receta|en qué estilo|con qué estilo|cómo se caracteriza|conocida por sus éxitos|qué personaje icónico|término japonés|porcentaje|según (el|la) (informe|estudio|encuesta)|más grande conocido|certificad|multiplatino|RIAA|lista de éxitos|ranking/i.test(
      text,
    )
  ) {
    return null;
  }
  if (
    /cómo se llama el año|cómo se llama la fecha|cómo se compara|qué característica distingue|en términos de|con qué país está asociad|tipografía|tipometr|longitud de las palabras|se estrenó|se estreno|se rodó|se rodo/i.test(
      text,
    )
  ) {
    return null;
  }
  if (options.length !== 4) return null;
  if (options.some((option) => option.length === 0 || option.length > 90)) return null;
  if (new Set(options.map(normalize)).size !== 4) return null;
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) return null;
  if (explanation.length < 10 || explanation.length > 320) return null;
  if (/todas las anteriores|ninguna de las anteriores/i.test(options.join(' '))) return null;
  if (/\b(creo que|probablemente|quizás|quizas)\b/i.test(text)) return null;

  return { text, options, correctIndex, explanation, category, difficulty };
}

const VERIFIER_PROMPT = `Eres un editor factual adversarial de un concurso familiar.
Asume que la pregunta contiene al menos un error o una ambigüedad y búscalo.
Recibirás una pregunta, sus opciones, el índice de la respuesta marcada como correcta y una explicación.
Debes comprobar:
1. Que la opción marcada sea realmente la respuesta correcta y que esté entre las opciones.
2. Que ninguna otra opción sea también defendible o igualmente válida.
3. Que ningún dato del enunciado o de la explicación sea falso (fechas, nombres, lugares, cifras, etimologías, títulos).
4. Que la pregunta tenga una única respuesta inequívoca y no dependa de la fuente o de la definición.
5. Que no dependa de porcentajes, estadísticas cambiantes, definiciones discutidas o superlativos ambiguos.
6. Que cada dato adicional del enunciado sea necesario y correcto.
7. Que no haya errores ortográficos ni gramaticales graves.
8. Que sea apta para todos los públicos.
Si la respuesta correcta no está entre las opciones, o hay otra opción defendible, o tienes cualquier duda razonable sobre un dato, marca valid=false.
Responde SOLO con este JSON: {"valid":true,"reason":""} o {"valid":false,"reason":"motivo breve"}.`;

/**
 * Segunda pasada de control: un editor escéptico revisa la pregunta antes de
 * mostrarla. Si el verificador falla, se acepta la pregunta para no bloquear
 * la partida.
 */
async function verifyQuestion(env: Env, question: Question): Promise<boolean> {
  try {
    const result: unknown = await env.AI.run(MODEL, {
      messages: [
        { role: 'system', content: VERIFIER_PROMPT },
        {
          role: 'user',
          content: JSON.stringify({
            question: question.text,
            options: question.options,
            correctIndex: question.correctIndex,
            correctAnswer: question.options[question.correctIndex],
            explanation: question.explanation,
          }),
        },
      ],
      max_tokens: 160,
      temperature: 0.1,
    });

    const raw = extractRaw(result);
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end <= start) return true;

    const data = JSON.parse(raw.slice(start, end + 1)) as {
      valid?: unknown;
      reason?: unknown;
    };

    if (data.valid === false) {
      console.warn('Pregunta descartada por el verificador:', String(data.reason ?? ''));
      return false;
    }
    return true;
  } catch (error) {
    console.warn('Verificador no disponible:', error);
    return true;
  }
}

/** Elige una forma de pregunta evitando la que domina en las últimas usadas. */
function pickForm(used: UsedQuestion[]): string {
  const recentStarts = used.slice(-2).map((item) => normalize(item.text).split(' ')[0]);
  const dominant = recentStarts[0] && recentStarts[0] === recentStarts[1] ? recentStarts[0] : null;

  if (!dominant) return randomOf(FORMS);

  const candidates = FORMS.filter((form) => normalize(form) !== dominant);
  return candidates.length ? randomOf(candidates) : randomOf(FORMS);
}

function buildPrompt(
  category: string,
  difficulty: Difficulty,
  used: UsedQuestion[],
  attempt: number,
): string {
  const subtopics = SUBTOPICS[category] ?? SUBTOPICS['Cultura general']!;
  const subtopic = randomOf(subtopics);
  const angle = randomOf(ANGLES);
  const form = pickForm(used);

  const recent = used
    .slice(-18)
    .map((item, index) => {
      const answer = item.answer ? ` → ${item.answer}` : '';
      return `${index + 1}. ${item.text}${answer}`;
    })
    .join('\n');

  const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const retry =
    attempt === 0
      ? ''
      : '\nTu intento anterior se descartó por repetido o inválido. Cambia de subtema, de hecho y de enfoque.';

  return `Genera UNA pregunta nueva de concurso en español.
Categoría: "${category}".
Subtema concreto: "${subtopic}".
Enfoque: ${angle}.
Prefiere empezar con la forma ${form}, pero si no encaja de forma natural usa otra forma interrogativa. Termina siempre en "?".
Dificultad: ${DIFFICULTY_LABEL[difficulty]}.

Reglas obligatorias:
- La pregunta debe pertenecer a la categoría "${category}" y tratar sobre ${CATEGORY_GUIDE[category] ?? 'temas de cultura general'}.
- Si el subtema cruza con otra categoría, enfoca la pregunta en el aspecto de "${category}". No preguntes sobre películas, series, canciones o libros salvo que la categoría sea Cine, Música, Literatura o Cultura general.
- Evita preguntas con varias respuestas posibles (obras en varios museos, instituciones con varias sedes).
- Usa un hecho muy conocido y documentado, apto para un concurso familiar. La variedad viene de cambiar de hecho y de enfoque, no de buscar curiosidades oscuras.
- La respuesta correcta debe ser un dato concreto y exacto: un nombre, un año, un lugar, una cifra o una obra.
- No uses estimaciones ni cifras aproximadas ("se estima", "alrededor de", "unos").
- No uses porcentajes, estadísticas cambiantes, certificaciones, rankings, listas de éxitos ni superlativos que dependan de la definición o de la fuente.
- No preguntes por autorías discutidas ("quién describió", "quién propuso") ni por datos que puedan cambiar con el tiempo.
- No preguntes por herramientas técnicas o instrumentos poco conocidos.
- Evita comparaciones vagas y preguntas de asociación; usa un hecho concreto y una respuesta única.
- No acumules datos cuantitativos; el enunciado debe ser breve y directo.
- Si mencionas una película, un libro o una canción, usa su título original, no una traducción.
- Exactamente 4 opciones diferentes y plausibles; una sola correcta e inequívoca.
- La explicación debe aclarar por qué es correcta (1 o 2 frases).
- No uses "todas las anteriores" ni "ninguna de las anteriores".
- No preguntes por el orden de una lista, por creencias populares ni por detalles secundarios.
- No repitas ninguna de estas preguntas ni ninguno de sus hechos o respuestas correctas:
${recent || '(ninguna)'}
- Elige otro hecho conocido, no una variante rara del mismo hecho.
- La respuesta correcta no puede coincidir con las respuestas ya usadas.
${retry}
Semilla creativa: ${nonce}

Devuelve SOLO este JSON:
{"question":"...","options":["...","...","...","..."],"correctIndex":0,"explanation":"..."}
correctIndex es el índice (0, 1, 2 o 3) de la opción correcta.`;
}

/**
 * Genera una pregunta con Workers AI. Devuelve null si el modelo no está
 * disponible o si ninguna de las respuestas supera la validación.
 */
export async function generateQuestion(
  env: Env,
  category: string,
  difficulty: Difficulty,
  used: UsedQuestion[],
): Promise<Question | null> {
  const attempts = 4;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const result: unknown = await env.AI.run(MODEL, {
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildPrompt(category, difficulty, used, attempt) },
        ],
        max_tokens: 600,
        temperature: 0.6,
      });

      const question = parseQuestion(extractRaw(result), category, difficulty);
      if (question && !isReused(question, used) && (await verifyQuestion(env, question))) {
        return question;
      }
    } catch (error) {
      console.warn('Workers AI no disponible:', error);
      break;
    }
  }

  return null;
}
