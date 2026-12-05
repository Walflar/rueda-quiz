# RUEDA QUIZ

**En producción:** <https://rueda-quiz.walflar98.workers.dev>

Concurso familiar de preguntas con ruleta, sala por QR y hasta **7 jugadores**. La televisión
(o el portátil) hace de pantalla principal y cada móvil es un pulsador. Las preguntas las genera
**Workers AI** y se validan antes de mostrarse. El anfitrión también puede jugar desde su móvil.

> Este proyecto partió de la especificación de `ChatGPTproyectoQUIZ.pdf`. La arquitectura elegida
> es **Cloudflare nativa** (Worker + Durable Objects + Workers AI + D1) en lugar de
> Next.js + Supabase: un solo despliegue, plan gratuito y sin servidores que mantener.

## Qué incluye

- **Sala con código de 6 caracteres y QR** para que los jugadores entren desde el móvil.
- **El anfitrión también juega**: desde el lobby pulsa «Jugar también», reserva su sitio y recibe
  un QR de mando para responder desde su móvil sin perder la pantalla de la TV.
- **Dos ruletas**: la del anfitrión elige categoría; cada ronda se sincroniza con `serverNow`.
- **8 categorías**: Historia, Geografía, Ciencia, Cine, Música, Deportes, Arte y Cultura general.
- **Modo competitivo** (ranking individual) y **cooperativo** (puntuación de equipo).
- **Dificultad** fácil / media / difícil, **5–12 rondas** y **10–30 s** por pregunta.
- **Puntuación** por acierto (100 pts + hasta 50 de rapidez).
- **Rachas**: los aciertos consecutivos multiplican los puntos (x2 desde 3, x3 desde 4 y x4
  desde 5). Un fallo reinicia la racha.
- **Premios finales**: racha de oro, el más rápido, francotirador y cero patatero.
- **Reconexión**: si un jugador recarga o pierde la conexión, recupera su sitio y sus puntos.
- **Preguntas con IA** validadas (4 opciones, una correcta, explicación). Cada ronda elige un
  subtema y un enfoque al azar, y un editor factual descarta preguntas falsas o ambiguas.
- **Antirrepetición global con D1**: las preguntas usadas se guardan y no vuelven a aparecer en
  partidas posteriores (memoria de las últimas 2000, con huella del hecho y origen).
- **La pregunta se genera mientras la ruleta gira**, así que suele estar lista al terminar.
- **Colchón de preguntas**: en segundo plano se dejan preparadas hasta 4 preguntas para las
  próximas rondas, sin bloquear la partida.
- **Respaldo de emergencia**: si Workers AI no está disponible, se usa un banco semilla con 128
  preguntas (16 por categoría) para que la partida nunca se quede colgada. Cuando una categoría
  se agota, se reutiliza la pregunta que hace más tiempo que no sale y se registra en el log.
- **Interfaz de concurso**: azul marino/morado/dorado, animaciones, sonidos, confeti y podio.
- **Responsive**: pantalla de TV para el anfitrión y vista vertical para el jugador.

## Cómo se juega

1. El anfitrión abre la web y pulsa **Crear partida**.
2. En la pantalla aparece el **código** y el **QR**. Los jugadores escanean el QR o entran en
   `/#/jugar/CODIGO`, eligen avatar y escriben su nombre.
3. Si el anfitrión también quiere jugar, pulsa **Jugar también** y escanea el QR de mando con su
   móvil. La televisión sigue siendo el marcador.
4. El anfitrión elige modo, dificultad, rondas y tiempo, y pulsa **Empezar partida**.
5. La ruleta elige categoría. Todos responden desde el móvil antes de que acabe el tiempo.
6. Al revelar se muestran la respuesta correcta, la explicación y los puntos.
7. Tras la última ronda aparecen el **podio**, los **premios** (o la puntuación del equipo).

## Desarrollo local

Requisitos: **Node.js 20+**.

```bash
npm install
npm run dev:offline
```

Abre <http://127.0.0.1:8787>. El modo `dev:offline` no necesita cuenta de Cloudflare y usa el
banco semilla, así que puedes probar todo el flujo sin gastar IA.

Para probar con **Workers AI real** (necesita sesión de Cloudflare):

```bash
npx wrangler login
npm run dev
```

Comprobaciones:

```bash
npm run check        # TypeScript
npm run dry          # bundle de producción sin desplegar
npm run test:unit    # banco de preguntas y detector de repeticiones (sin servidor)
npm run test:smoke   # prueba completa contra el servidor en marcha
npm run test:replay  # varias partidas seguidas y reinicio, sin repetir preguntas
npm run test:variety # mide variedad y repeticiones del motor de preguntas
```

`test:smoke` crea una sala, mete al anfitrión como jugador y a 6 invitados, rechaza al octavo,
juega dos rondas, comprueba que la solución no se filtra antes de tiempo, la puntuación, la
reconexión y la clasificación.

`test:replay` juega varias partidas en la misma sala (por defecto 3 partidas de 2 rondas),
reinicia entre ellas y comprueba que ninguna pregunta repite un hecho ya visto. Se puede ajustar:

```bash
$env:GAMES="4"; $env:ROUNDS="8"; npm run test:replay
```

`test:variety` juega varias partidas y muestra las preguntas generadas, los milisegundos de cada
ronda y cuántas repiten texto o hecho. Falla si encuentra repeticiones. Acepta `BASE_URL` para
apuntar a producción:

```bash
$env:BASE_URL="https://rueda-quiz.walflar98.workers.dev"; npm run test:variety -- 8
```

## Despliegue en Cloudflare

El Worker se llama `rueda-quiz` (ver `wrangler.jsonc`). Desde la carpeta del proyecto:

```bash
npx wrangler login
npm run deploy
```

El primer despliegue crea la migración del Durable Object (`v1`, SQLite). La web queda en
`https://rueda-quiz.<tu-subdominio>.workers.dev`.

### Historial global con D1

La base `rueda-quiz` ya está creada y vinculada como `DB` en `wrangler.jsonc`. La tabla
`asked_questions` se crea sola en la primera pregunta y guarda el enunciado, la respuesta
correcta, la categoría, la dificultad, la huella del hecho (`fingerprint`) y el origen
(`ai`, `seed` o `pool`). Cada partida consulta las últimas 2000 preguntas y el generador las
evita, incluidas las de otras personas.

Si necesitas recrearla en otra cuenta:

```bash
npx wrangler d1 create rueda-quiz
# pega el database_id que devuelve en wrangler.jsonc
npm run deploy
```

Para consultar cuántas preguntas hay guardadas y su origen:

```bash
npx wrangler d1 execute rueda-quiz --remote --command "SELECT COUNT(*) AS total, SUM(CASE WHEN source='ai' THEN 1 ELSE 0 END) AS ai, SUM(CASE WHEN source='seed' THEN 1 ELSE 0 END) AS seed, SUM(CASE WHEN source='pool' THEN 1 ELSE 0 END) AS pool FROM asked_questions"
```

Para detectar hechos repetidos en el historial:

```bash
npx wrangler d1 execute rueda-quiz --remote --command "SELECT fingerprint, COUNT(*) AS n FROM asked_questions GROUP BY fingerprint HAVING n > 1 ORDER BY n DESC"
```

## Bindings

| Binding     | Recurso          | Uso                                              |
| ----------- | ---------------- | ------------------------------------------------ |
| `GAME_ROOM` | Durable Object   | Una sala = un DO con WebSocket y estado autoritativo |
| `AI`        | Workers AI       | Generación de preguntas                          |
| `DB`        | D1               | Historial global y antirrepetición entre partidas |

## Estructura

```
src/
  index.ts        Worker: /api/games, /api/games/:code, /api/health
  room.ts         Durable Object GameRoom: fases, WebSocket, timers, puntuación
  ai.ts           Prompt, verificación factual, validación y detector de repeticiones
  topics.ts       Subcategorías, enfoques y guía temática por categoría
  seed.ts         Banco de respaldo base (24 preguntas)
  seed-extra.ts   Ampliación del banco de respaldo (104 preguntas)
  categories.ts   Categorías, colores e iconos
  types.ts        Tipos compartidos y bindings
public/
  index.html      Shell de la SPA
  app.js          Router por hash (#/, #/sala/CODE, #/jugar/CODE)
  styles.css      Diseño completo
  views/          landing.js, host.js, player.js
  lib/            ws.js, api.js, store.js, qr.js, wheel.js, sound.js, confetti.js, awards.js, dom.js
  vendor/         qrcode-generator (QR en el navegador)
tests/
  unit.mjs        Banco de preguntas y detector de repeticiones
  smoke.mjs       Prueba de humo del flujo completo
  replay.mjs      Varias partidas seguidas con reinicio, sin repeticiones
  variety.mjs     Medición de variedad y repeticiones del motor de preguntas
  load-ts.mjs     Carga módulos TypeScript en Node con esbuild
```

## Notas y límites

- No hay cuentas ni base de datos de usuarios: el anfitrión guarda su token en `localStorage` y
  los jugadores su `playerId`/token para reconectar.
- Una sala vive en su Durable Object. Si se abandona mucho tiempo, Cloudflare puede hibernarla;
  al volver a entrar se restaura el estado guardado.
- El host puede expulsar jugadores y volver al lobby; eso reinicia los marcadores.
- El enlace de la televisión incluye el token del anfitrión (`?t=...`). No lo compartas fuera de
  casa: quien lo tenga puede controlar la partida.
- El QR de mando del anfitrión (`?p=...`) es personal: permite responder en su nombre. Muéstralo
  solo en su móvil.
- La puntuación con racha se aplica sobre la base de 100 pts + rapidez, así que una racha larga
  puede valer hasta 600 pts por pregunta.
- La pregunta se empieza a generar en cuanto gira la ruleta. Normalmente está lista al terminar;
  si el modelo tarda más, se muestra la fase «Preparando pregunta…».
- En segundo plano se preparan hasta 4 preguntas de reserva. Si no están listas a tiempo, la ronda
  espera a la generación normal.
- Si Workers AI o D1 fallan, la partida sigue con el banco semilla de 128 preguntas y la
  antirrepetición de la propia sala: nunca se queda bloqueada. Si una categoría se agota, se
  reutiliza la pregunta usada hace más tiempo y se deja constancia en el log del Worker.
