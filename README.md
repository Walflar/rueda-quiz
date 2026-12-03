# RUEDA QUIZ

**En producción:** <https://rueda-quiz.walflar98.workers.dev>

Concurso familiar de preguntas con ruleta, sala por QR y hasta **6 jugadores**. La televisión
(o el portátil) hace de pantalla principal y cada móvil es un pulsador. Las preguntas las genera
**Workers AI** y se validan antes de mostrarse.

> Este proyecto partió de la especificación de `ChatGPTproyectoQUIZ.pdf`. La arquitectura elegida
> es **Cloudflare nativa** (Worker + Durable Objects + Workers AI + D1 opcional) en lugar de
> Next.js + Supabase: un solo despliegue, plan gratuito y sin servidores que mantener.

## Qué incluye

- **Sala con código de 6 caracteres y QR** para que los jugadores entren desde el móvil.
- **Dos ruletas**: la del anfitrión elige categoría; cada ronda se sincroniza con `serverNow`.
- **8 categorías**: Historia, Geografía, Ciencia, Cine, Música, Deportes, Arte y Cultura general.
- **Modo competitivo** (ranking individual) y **cooperativo** (puntuación de equipo).
- **Dificultad** fácil / media / difícil, **5–12 rondas** y **10–30 s** por pregunta.
- **Puntuación** por acierto (100 pts + hasta 50 de rapidez).
- **Reconexión**: si un jugador recarga o pierde la conexión, recupera su sitio y sus puntos.
- **Preguntas con IA** validadas (4 opciones, una correcta, explicación) y **antirrepetición**
  dentro de la partida; con D1 también entre partidas.
- **Respaldo de emergencia**: si Workers AI no está disponible, se usa un banco semilla de 24
  preguntas para que la partida nunca se quede colgada.
- **Interfaz de concurso**: azul marino/morado/dorado, animaciones, sonidos, confeti y podio.
- **Responsive**: pantalla de TV para el anfitrión y vista vertical para el jugador.

## Cómo se juega

1. El anfitrión abre la web y pulsa **Crear partida**.
2. En la pantalla aparece el **código** y el **QR**. Los jugadores escanean el QR o entran en
   `/#/jugar/CODIGO`, eligen avatar y escriben su nombre.
3. El anfitrión elige modo, dificultad, rondas y tiempo, y pulsa **Empezar partida**.
4. La ruleta elige categoría. Todos responden desde el móvil antes de que acabe el tiempo.
5. Al revelar se muestran la respuesta correcta, la explicación y los puntos.
6. Tras la última ronda aparece el **podio** (o la puntuación del equipo).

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
npm run check      # TypeScript
npm run dry        # bundle de producción sin desplegar
npm run test:smoke # prueba completa contra el servidor en marcha
```

`test:smoke` crea una sala, mete 6 jugadores, rechaza al séptimo, juega dos rondas, comprueba
que la solución no se filtra antes de tiempo, la puntuación, la reconexión y la clasificación.

## Despliegue en Cloudflare

El Worker se llama `rueda-quiz` (ver `wrangler.jsonc`). Desde la carpeta del proyecto:

```bash
npx wrangler login
npm run deploy
```

El primer despliegue crea la migración del Durable Object (`v1`, SQLite). La web queda en
`https://rueda-quiz.<tu-subdominio>.workers.dev`.

### Historial global opcional con D1

Sin D1 el juego funciona igual (antirrepetición dentro de cada partida). Para evitar repetir
preguntas **entre partidas**:

```bash
npx wrangler d1 create rueda-quiz
```

Copia el `database_id` que devuelve y descomenta el bloque `d1_databases` de `wrangler.jsonc`
(binding `DB`). La tabla `asked_questions` se crea sola en la primera pregunta. Después:

```bash
npm run deploy
```

## Bindings

| Binding     | Recurso          | Uso                                              |
| ----------- | ---------------- | ------------------------------------------------ |
| `GAME_ROOM` | Durable Object   | Una sala = un DO con WebSocket y estado autoritativo |
| `AI`        | Workers AI       | Generación de preguntas                          |
| `DB`        | D1 (opcional)    | Historial global y antirrepetición entre partidas |

## Estructura

```
src/
  index.ts        Worker: /api/games, /api/games/:code, /api/health
  room.ts         Durable Object GameRoom: fases, WebSocket, timers, puntuación
  ai.ts           Prompt, parseo y validación de preguntas de Workers AI
  seed.ts         24 preguntas de respaldo
  categories.ts   Categorías, colores e iconos
  types.ts        Tipos compartidos y bindings
public/
  index.html      Shell de la SPA
  app.js          Router por hash (#/, #/sala/CODE, #/jugar/CODE)
  styles.css      Diseño completo
  views/          landing.js, host.js, player.js
  lib/            ws.js, api.js, store.js, qr.js, sound.js, confetti.js, dom.js
  vendor/         qrcode-generator (QR en el navegador)
tests/
  smoke.mjs       Prueba de humo del flujo completo
```

## Notas y límites

- No hay cuentas ni base de datos de usuarios: el anfitrión guarda su token en `localStorage` y
  los jugadores su `playerId`/token para reconectar.
- Una sala vive en su Durable Object. Si se abandona mucho tiempo, Cloudflare puede hibernarla;
  al volver a entrar se restaura el estado guardado.
- El host puede expulsar jugadores y volver al lobby; eso reinicia los marcadores.
- El enlace de la televisión incluye el token del anfitrión (`?t=...`). No lo compartas fuera de
  casa: quien lo tenga puede controlar la partida.
- Workers AI puede tardar unos segundos por pregunta; mientras tanto se muestra la fase
  «Preparando pregunta…».
