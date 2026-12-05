/**
 * Pruebas unitarias del banco de preguntas y del detector de repeticiones.
 *
 * No necesita Worker ni Workers AI: carga los módulos TypeScript con esbuild.
 *
 * Uso: node tests/unit.mjs
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTs } from './load-ts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const { SEED_QUESTIONS, isReused, questionFingerprint, normalize } = await loadTs(
  `export { SEED_QUESTIONS } from './src/seed';
   export { isReused, questionFingerprint, normalize } from './src/ai';`,
  root,
);

const CATEGORIES = [
  'Historia',
  'Geografía',
  'Ciencia',
  'Cine',
  'Música',
  'Deportes',
  'Arte',
  'Cultura general',
];
const DIFFICULTIES = ['facil', 'media', 'dificil'];

let checks = 0;

function assert(condition, message) {
  checks += 1;
  if (!condition) throw new Error(`❌ ${message}`);
}

function makeQuestion(text, answer, category = 'Cultura general') {
  return {
    text,
    options: [answer, 'Opción B', 'Opción C', 'Opción D'],
    correctIndex: 0,
    explanation: 'Explicación de prueba suficientemente larga.',
    category,
    difficulty: 'media',
  };
}

function usedOf(question) {
  return [{ text: question.text, answer: question.options[question.correctIndex] }];
}

// ---------------------------------------------------------------------------
// 1. Banco de emergencia
// ---------------------------------------------------------------------------

console.log('Banco de emergencia');
assert(SEED_QUESTIONS.length >= 120, `Hay ${SEED_QUESTIONS.length} preguntas; se esperaban al menos 120`);

const byCategory = new Map();
const byText = new Map();

for (const question of SEED_QUESTIONS) {
  const where = `[${question.category}] ${question.text}`;
  assert(CATEGORIES.includes(question.category), `Categoría desconocida en ${where}`);
  assert(DIFFICULTIES.includes(question.difficulty), `Dificultad no válida en ${where}`);
  assert(typeof question.text === 'string', `Texto no válido en ${where}`);
  assert(question.text.length >= 10 && question.text.length <= 200, `Longitud de texto no válida en ${where}`);
  assert(question.text.trim().endsWith('?'), `La pregunta no termina en "?" en ${where}`);
  assert(Array.isArray(question.options) && question.options.length === 4, `Debe tener 4 opciones en ${where}`);
  assert(
    question.options.every((option) => typeof option === 'string' && option.trim().length > 0 && option.length <= 90),
    `Opción vacía o demasiado larga en ${where}`,
  );
  assert(
    new Set(question.options.map((option) => normalize(option))).size === 4,
    `Opciones repetidas en ${where}`,
  );
  assert(
    Number.isInteger(question.correctIndex) &&
      question.correctIndex >= 0 &&
      question.correctIndex <= 3,
    `correctIndex no válido en ${where}`,
  );
  assert(
    typeof question.explanation === 'string' &&
      question.explanation.length >= 10 &&
      question.explanation.length <= 320,
    `Explicación no válida en ${where}`,
  );

  const key = normalize(question.text);
  assert(!byText.has(key), `Pregunta duplicada: "${question.text}" (ya estaba como "${byText.get(key)}")`);
  byText.set(key, question.text);
  byCategory.set(question.category, (byCategory.get(question.category) ?? 0) + 1);
}

for (const category of CATEGORIES) {
  const count = byCategory.get(category) ?? 0;
  assert(count >= 15, `La categoría ${category} tiene ${count} preguntas; se esperaban al menos 15`);
  console.log(`  ${category}: ${count}`);
}
console.log(`  Total: ${SEED_QUESTIONS.length} · sin textos duplicados`);

// La huella del hecho no debería repetirse dentro del banco.
const byFingerprint = new Map();
for (const question of SEED_QUESTIONS) {
  const fingerprint = questionFingerprint(question);
  assert(
    !byFingerprint.has(fingerprint),
    `Huella de hecho duplicada entre "${byFingerprint.get(fingerprint)}" y "${question.text}"`,
  );
  byFingerprint.set(fingerprint, question.text);
}

// Dos preguntas distintas del banco no deben bloquearse entre sí.
let internalCollisions = 0;
for (const category of CATEGORIES) {
  const list = SEED_QUESTIONS.filter((question) => question.category === category);
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const left = list[i];
      const right = list[j];
      if (isReused(left, usedOf(right))) {
        internalCollisions += 1;
        console.log(`  ⚠️  El detector considera repetidas: "${left.text}" y "${right.text}"`);
      }
    }
  }
}
assert(internalCollisions === 0, `Hay ${internalCollisions} pares del banco que el detector marca como repetidos`);

// ---------------------------------------------------------------------------
// 2. Detector de repeticiones
// ---------------------------------------------------------------------------

console.log('\nDetector de repeticiones');

const exact = makeQuestion('¿Quién pintó la Mona Lisa?', 'Leonardo da Vinci');
assert(isReused(exact, usedOf(exact)), 'El mismo enunciado debe considerarse repetido');

const mona = makeQuestion('¿Quién pintó la Mona Lisa?', 'Leonardo da Vinci');
const gioconda = makeQuestion('¿Qué artista creó La Gioconda?', 'Leonardo da Vinci');
assert(isReused(gioconda, usedOf(mona)), 'La Gioconda y la Mona Lisa son el mismo hecho');

const australia = makeQuestion('¿Cuál es la capital de Australia?', 'Canberra');
const australiaParaphrase = makeQuestion('¿Qué ciudad es la capital de Australia?', 'Canberra');
assert(
  isReused(australiaParaphrase, usedOf(australia)),
  'Una paráfrasis clara de la misma pregunta debe bloquearse',
);

const jaws = makeQuestion('¿Quién dirigió la película "Tiburón" de 1975?', 'Steven Spielberg', 'Cine');
const jurassic = makeQuestion('¿Quién dirigió "Jurassic Park" de 1993?', 'Steven Spielberg', 'Cine');
assert(
  !isReused(jurassic, usedOf(jaws)),
  'Dos películas distintas del mismo director no deben bloquearse',
);

const football = makeQuestion('¿Cuántos jugadores tiene un equipo de fútbol?', '11', 'Deportes');
const basketball = makeQuestion('¿Cuántos jugadores tiene un equipo de baloncesto?', '5', 'Deportes');
assert(
  !isReused(basketball, usedOf(football)),
  'Dos preguntas numéricas distintas no deben bloquearse',
);

const leap = makeQuestion('¿Cuántos días tiene un año bisiesto?', '366');
const normalYear = makeQuestion('¿Cuántos días tiene un año normal?', '365');
assert(!isReused(normalYear, usedOf(leap)), 'Año bisiesto y año normal son hechos distintos');

const leapAgain = makeQuestion('¿Cuántos días tiene un año bisiesto?', '366');
assert(isReused(leapAgain, usedOf(leap)), 'La misma pregunta numérica debe bloquearse');

const gold = makeQuestion('¿Cuál es el símbolo químico del oro?', 'Au');
const silver = makeQuestion('¿Cuál es el símbolo químico de la plata?', 'Ag');
assert(!isReused(silver, usedOf(gold)), 'Oro y plata son hechos distintos');

const sameAnswerDifferentSubject = makeQuestion('¿Qué país es famoso por la pizza?', 'Italia');
const italyBoot = makeQuestion('¿Qué país tiene forma de bota?', 'Italia');
assert(
  !isReused(italyBoot, usedOf(sameAnswerDifferentSubject)),
  'Dos hechos distintos con la misma respuesta deben permitirse',
);

console.log(`  ✅ ${checks} comprobaciones superadas`);
console.log('\n🎉 Pruebas unitarias completadas sin errores');
