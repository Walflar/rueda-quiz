import { RoomSocket } from '../lib/ws.js';
import { checkGame } from '../lib/api.js';
import { getPlayer, setPlayer, clearPlayer } from '../lib/store.js';
import {
  $,
  escapeHtml,
  showToast,
  ranking,
  remainingMs,
  categoryInfo,
} from '../lib/dom.js';
import { sound, toggleMuted, isMuted } from '../lib/sound.js';
import { animateWheel, stopWheel } from '../lib/wheel.js';
import { CATEGORIES, SEGMENT_DEGREES } from '../lib/categories.js';
import { burst } from '../lib/confetti.js';
import { computeAwards } from '../lib/awards.js';

const AVATARS = ['🦊', '🐼', '🐸', '🦁', '🐙', '🦄', '🐯', '🐨', '🐵', '🦉', '🐳', '🐝'];
const LETTERS = ['A', 'B', 'C', 'D'];

function screenMessage(root, title, message, actionLabel = 'Volver al inicio', actionHref = '#/') {
  root.innerHTML = `
    <div class="player-screen">
      <div class="player-top">
        <div class="brand">Rueda <span>Quiz</span></div>
      </div>
      <main class="player-main">
        <div class="center-card">
          <div class="big-emoji">🎯</div>
          <h2>${escapeHtml(title)}</h2>
          <p class="player-note">${escapeHtml(message)}</p>
          <a class="btn btn-gold btn-block" href="${actionHref}">${escapeHtml(actionLabel)}</a>
        </div>
      </main>
    </div>
  `;
}

function joinScreen(root, code, errorMessage, onJoin) {
  let avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];

  root.innerHTML = `
    <div class="player-screen">
      <div class="player-top">
        <div class="brand">Rueda <span>Quiz</span></div>
        <div class="pill" style="margin-left:auto">Sala <strong>${code}</strong></div>
      </div>

      <main class="player-main">
        <div class="center-card">
          <div class="big-emoji">🎮</div>
          <h2>Únete a la partida</h2>
          <p class="player-note">Elige tu avatar y escribe tu nombre o apodo.</p>

          <div class="avatar-picker" id="avatarPicker">
            ${AVATARS.map(
              (option) =>
                `<button class="avatar-option ${option === avatar ? 'active' : ''}" data-avatar="${option}" type="button">${option}</button>`,
            ).join('')}
          </div>

          <div class="field" style="width:100%">
            <label for="playerName">Tu nombre</label>
            <input
              class="input"
              id="playerName"
              maxlength="14"
              placeholder="Ej. Lucía"
              autocomplete="nickname"
              style="text-align:center"
            />
          </div>

          <button class="btn btn-gold btn-lg btn-block" id="joinButton" type="button">
            Entrar en la sala
          </button>
          <p class="player-note" id="joinError" style="color:var(--red);min-height:18px">${escapeHtml(
            errorMessage,
          )}</p>
        </div>
      </main>
    </div>
  `;

  const picker = $('#avatarPicker', root);
  const input = $('#playerName', root);
  const button = $('#joinButton', root);
  const error = $('#joinError', root);

  picker?.addEventListener('click', (event) => {
    const target = event.target.closest('[data-avatar]');
    if (!target) return;
    avatar = target.dataset.avatar;
    picker.querySelectorAll('.avatar-option').forEach((element) => {
      element.classList.toggle('active', element.dataset.avatar === avatar);
    });
    sound.click();
  });

  const submit = () => {
    const name = input.value.trim().replace(/\s+/g, ' ');
    if (name.length < 2) {
      error.textContent = 'Escribe un nombre de al menos 2 caracteres.';
      input.focus();
      return;
    }
    error.textContent = '';
    sound.unlock();
    onJoin({ name, avatar });
  };

  button?.addEventListener('click', submit);
  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') submit();
  });
  input?.focus();
}

export async function renderPlayer(root, code, params) {
  // Enlace de mando del anfitrión: entra directamente con su jugador reservado.
  const controllerToken = params?.get('p')?.trim() || '';
  if (controllerToken) {
    const current = getPlayer(code);
    if (!current || current.token !== controllerToken) {
      setPlayer(code, { token: controllerToken, playerId: '', name: '', avatar: '' });
    }
  }

  const info = await checkGame(code).catch(() => ({ exists: true }));
  if (info.exists === false) {
    screenMessage(root, 'Sala no encontrada', 'Ese código no existe. Revisa el código de la pantalla.');
    return () => {};
  }

  const session = getPlayer(code);

  if (!session && info.phase && info.phase !== 'lobby') {
    screenMessage(
      root,
      'La partida ya ha comenzado',
      'Solo puedes entrar antes de que el anfitrión empiece. Pídele que vuelva a la sala de espera.',
    );
    return () => {};
  }

  if (!session && typeof info.players === 'number' && info.players >= 7) {
    screenMessage(root, 'Sala completa', 'Ya hay 7 jugadores. Espera a que se libere un sitio.');
    return () => {};
  }

  let activeCleanup = () => {};

  const launch = (join, existingSession) => {
    activeCleanup();
    activeCleanup = startSession(root, code, join, existingSession, (message) => {
      joinScreen(root, code, message, launch);
    });
  };

  if (!session) {
    joinScreen(root, code, '', launch);
    return () => activeCleanup();
  }

  launch({ name: session.name, avatar: session.avatar }, session);
  return () => activeCleanup();
}

function startSession(root, code, join, session, onRetry) {
  root.innerHTML = `
    <div class="player-screen">
      <header class="player-top">
        <div class="player-id">
          <span class="avatar" id="myAvatar">${session?.avatar ?? join.avatar ?? '🎮'}</span>
          <span class="name" id="myName">${escapeHtml(session?.name ?? join.name ?? 'Conectando…')}</span>
          <span class="dot connecting" id="connDot"></span>
        </div>
        <button class="pill" id="muteBtn" type="button" title="Sonido">🔊</button>
        <div class="player-score">
          <strong id="myScore">0</strong>
          <span>puntos</span>
        </div>
      </header>
      <main class="player-main" id="playerMain"></main>
    </div>
  `;

  const main = $('#playerMain', root);
  const myAvatar = $('#myAvatar', root);
  const myName = $('#myName', root);
  const myScore = $('#myScore', root);

  let socket = null;
  let state = null;
  let offset = 0;
  let animationFrame = 0;
  let signature = '';
  let lastSoundKey = '';
  let lastCountdown = -1;
  let currentSession = session;

  const muteButton = $('#muteBtn', root);
  if (muteButton) muteButton.textContent = isMuted() ? '🔇' : '🔊';
  muteButton?.addEventListener('click', () => {
    toggleMuted();
    if (muteButton) muteButton.textContent = isMuted() ? '🔇' : '🔊';
  });

  function setStatus(status) {
    const dot = $('#connDot', root);
    if (dot) dot.className = `dot ${status}`;
  }

  function connect() {
    socket = new RoomSocket({
      code,
      role: 'player',
      token: currentSession?.token ?? '',
      join: { name: join.name, avatar: join.avatar },
      onStatus: setStatus,
      onWelcome: (message) => {
        currentSession = {
          playerId: message.playerId,
          token: message.token,
          name: message.name,
          avatar: message.avatar,
        };
        setPlayer(code, currentSession);
        if (myAvatar) myAvatar.textContent = message.avatar;
        if (myName) myName.textContent = message.name;
        sound.join();
        showToast(`¡Hola, ${message.name}!`, 'success');
      },
      onState: (next) => {
        state = next;
        offset = next.serverNow - Date.now();
        render(next);
      },
      onError: (message) => {
        if (message.code === 'session') {
          clearPlayer(code);
          socket?.close();
          onRetry(message.message);
          return;
        }
        if (message.code === 'started') {
          clearPlayer(code);
          socket?.close();
          screenMessage(
            root,
            'La partida ya ha comenzado',
            'No hemos podido recuperar tu sitio. Pide al anfitrión que vuelva a la sala de espera.',
          );
          return;
        }
        if (message.code === 'name' || message.code === 'full') {
          socket?.close();
          onRetry(message.message);
          return;
        }
        showToast(message.message || 'Error en la partida', 'error');
      },
    });
    socket.connect();
  }

  function render(next) {
    const you = next.you;
    if (you) {
      if (myAvatar) myAvatar.textContent = you.avatar;
      if (myName) myName.textContent = `${you.name}${you.isHost ? ' 👑' : ''}`;
      if (myScore) myScore.textContent = String(you.score);
    }

    const nextSignature = [
      next.phase,
      next.round,
      next.question?.text ?? '',
      you?.answer ?? 'x',
      you?.points ?? 0,
      you?.score ?? 0,
      next.players.length,
    ].join('::');

    if (nextSignature === signature) {
      return;
    }
    signature = nextSignature;

    stopWheel($('#playerWheel', main));

    switch (next.phase) {
      case 'lobby':
        main.innerHTML = lobbyMarkup(next);
        break;
      case 'spinning':
        main.innerHTML = spinningMarkup(next);
        requestAnimationFrame(() => spinPlayerWheel(next));
        break;
      case 'loading': {
        const info = categoryInfo(next.category);
        main.innerHTML = `
          <div class="center-card">
            <div class="big-emoji">${info.icon}</div>
            <h2>${escapeHtml(info.name)}</h2>
            <p class="player-note">La IA está escribiendo una pregunta nueva…</p>
          </div>`;
        break;
      }
      case 'question':
        main.innerHTML = questionMarkup(next);
        break;
      case 'reveal':
        main.innerHTML = revealMarkup(next);
        break;
      case 'finished':
        main.innerHTML = finishedMarkup(next);
        break;
    }

    playSound(next);
  }

  function lobbyMarkup(next) {
    const you = next.you;
    return `
      <div class="center-card">
        <div class="big-emoji">${you?.avatar ?? '🎮'}</div>
        <h2>¡Estás dentro${you ? `, ${escapeHtml(you.name)}` : ''}!</h2>
        <p class="player-note">
          ${
            you?.isHost
              ? 'Cuando quieras, pulsa «Empezar partida» en la pantalla principal.'
              : 'Esperando a que el anfitrión empiece la partida…'
          }
        </p>
        <div class="lobby-players" style="width:100%">
          ${next.players
            .map(
              (player) => `
              <div class="lobby-player">
                <span class="avatar">${player.avatar}</span>
                <span class="name">${escapeHtml(player.name)}${player.isHost ? ' 👑' : ''}</span>
                ${player.id === you?.id ? '<span class="pill" style="padding:4px 9px;font-size:9px">Tú</span>' : ''}
              </div>`,
            )
            .join('')}
        </div>
        <button class="btn btn-ghost btn-block" id="leaveBtn" type="button">Salir de la sala</button>
      </div>`;
  }

  function spinningMarkup(next) {
    return `
      <div class="center-card player-spin-card">
        <div class="wheel-wrap player-wheel-wrap">
          <div class="wheel-pointer"></div>
          <div class="wheel player-wheel" id="playerWheel">
            <div class="wheel-face"></div>
            <div class="wheel-labels">
              ${CATEGORIES.map(
                (item, index) => `
                <div class="wheel-spoke" style="--angle:${index * SEGMENT_DEGREES + SEGMENT_DEGREES / 2}deg">
                  <span>${item.icon}</span>
                </div>`,
              ).join('')}
            </div>
            <div class="wheel-hub" id="playerWheelHub">🎡</div>
          </div>
        </div>
        <h2 id="playerSpinTitle">La ruleta está girando…</h2>
        <p class="player-note" id="playerSpinNote">
          Prepara los dedos, la categoría está a punto de salir.
        </p>
      </div>`;
  }

  function spinPlayerWheel(next) {
    const wheel = $('#playerWheel', main);
    if (!wheel) return;

    const end = next.spinEndsAt ?? Date.now() + 4800;
    // Aterriza ~450 ms antes del cambio de fase para que se vea la categoría.
    const duration = Math.max(1200, end - (Date.now() + offset) - 450);
    const info = categoryInfo(next.category);

    animateWheel(wheel, {
      targetIndex: next.wheelIndex,
      duration,
      onLand: () => {
        const hub = $('#playerWheelHub', main);
        if (hub) hub.textContent = info.icon;

        const title = $('#playerSpinTitle', main);
        if (title) title.textContent = `¡${info.name}!`;

        const note = $('#playerSpinNote', main);
        if (note) note.textContent = 'La pregunta está en camino…';
      },
    });
  }

  function questionMarkup(next) {
    const question = next.question;
    if (!question) return '';
    const you = next.you;
    const answered = you?.answer !== null && you?.answer !== undefined;
    const category = categoryInfo(next.category);
    const streak = you?.streak ?? 0;
    const nextMultiplier = you?.nextMultiplier ?? 1;

    return `
      <div class="player-timer">
        <div class="row">
          <span>${category.icon} ${escapeHtml(category.name)}</span>
          <span class="seconds" id="secondsLeft">${next.secondsPerQuestion}</span>
        </div>
        <div class="timer"><div class="timer-fill" id="timerFill"></div></div>
      </div>

      ${
        streak >= 2
          ? `<div class="streak-badge">🔥 Racha de ${streak} · próximo acierto x${nextMultiplier}</div>`
          : ''
      }

      <h2 class="player-question">${escapeHtml(question.text)}</h2>

      <div class="answer-grid">
        ${question.options
          .map((option, index) => {
            const selected = you?.answer === index;
            return `
              <button
                class="answer-btn ${selected ? 'selected' : ''}"
                data-choice="${index}"
                ${answered ? 'disabled' : ''}
                type="button"
              >
                <span class="letter">${LETTERS[index]}</span>
                <span>${escapeHtml(option)}</span>
              </button>`;
          })
          .join('')}
      </div>

      <p class="player-note" id="answerNote">
        ${answered ? '✅ Respuesta enviada. Esperando al resto…' : 'Toca una respuesta. Solo tienes una oportunidad.'}
      </p>
    `;
  }

  function revealMarkup(next) {
    const you = next.you;
    const question = next.question;
    if (!question) return '';
    const correct = Boolean(you?.correct);
    const answered = you?.answer !== null && you?.answer !== undefined;
    const badgeClass = !answered ? 'wait' : correct ? 'ok' : 'ko';
    const badgeText = !answered ? 'Sin respuesta' : correct ? '¡Correcto!' : 'Incorrecto';
    const streak = you?.streak ?? 0;
    const multiplier = you?.multiplier ?? 1;

    return `
      <div class="center-card">
        <div class="reveal-badge ${badgeClass}">${badgeText}</div>
        <div class="points-big ${you?.points ? '' : 'zero'}">+${you?.points ?? 0}</div>
        ${
          correct && streak >= 2
            ? `<div class="streak-badge">🔥 Racha de ${streak}${multiplier > 1 ? ` · x${multiplier}` : ''}</div>`
            : ''
        }
        <p class="player-note">
          ${
            correct
              ? '¡Buen trabajo! Has sumado puntos.'
              : 'La respuesta correcta está marcada en verde.'
          }
        </p>

        <div class="options" style="grid-template-columns:1fr;width:100%">
          ${question.options
            .map((option, index) => {
              let className = 'option';
              if (index === next.correctIndex) className += ' correct';
              else if (you?.answer === index) className += ' wrong';
              else className += ' dim';
              return `
                <div class="${className}">
                  <span class="letter">${LETTERS[index]}</span>
                  <span>${escapeHtml(option)}</span>
                </div>`;
            })
            .join('')}
        </div>

        <div class="explanation" style="width:100%">${escapeHtml(next.explanation ?? '')}</div>
        <p class="player-note">
          Llevas <strong>${you?.score ?? 0} puntos</strong>. Esperando al anfitrión…
        </p>
      </div>`;
  }

  function finishedMarkup(next) {
    const you = next.you;
    const ranked = ranking(next.players);
    const position = ranked.findIndex((player) => player.id === you?.id) + 1;
    const total = next.mode === 'cooperative' ? next.teamScore : you?.score ?? 0;
    const mine = computeAwards(next.players).filter((award) => award.player.id === you?.id);

    return `
      <div class="center-card">
        <div class="big-emoji">${position === 1 ? '🏆' : '🎉'}</div>
        <h2>${position === 1 ? '¡Has ganado!' : `Has quedado ${position}º`}</h2>
        <div class="points-big">${total}</div>
        <p class="player-note">
          ${next.mode === 'cooperative' ? 'Puntos del equipo' : 'Tus puntos'}
        </p>
        ${
          mine.length
            ? `<div class="awards mine">
                 <div class="awards-title">Tus premios</div>
                 <div class="awards-grid">
                   ${mine
                     .map(
                       (award) => `
                     <div class="award">
                       <span class="award-icon">${award.icon}</span>
                       <div class="award-copy">
                         <strong>${award.title}</strong>
                         <span>${escapeHtml(award.detail)}</span>
                       </div>
                     </div>`,
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }
        <p class="player-note">Espera a que el anfitrión inicie otra partida.</p>
      </div>`;
  }

  function playSound(next) {
    const key = `${next.phase}:${next.round}`;
    if (key === lastSoundKey) return;
    if (next.phase === 'question') {
      if (next.round === 1) sound.start();
      else sound.roundStart();
    }
    if (next.phase === 'reveal') {
      if (next.you?.correct) sound.correct();
      else sound.wrong();
    }
    if (next.phase === 'finished') {
      sound.finish();
      if (next.you && ranking(next.players)[0]?.id === next.you.id) burst();
    }
    lastSoundKey = key;
  }

  function updateTimer() {
    if (!state || state.phase !== 'question' || !state.roundEndsAt) {
      lastCountdown = -1;
      animationFrame = requestAnimationFrame(updateTimer);
      return;
    }

    const left = remainingMs(state, offset);
    const total = state.secondsPerQuestion * 1000;
    const percent = Math.max(0, Math.min(100, (left / total) * 100));
    const secondsLeft = Math.ceil(left / 1000);

    const fill = $('#timerFill', root);
    if (fill) {
      fill.style.width = `${percent}%`;
      fill.classList.toggle('low', left <= 5000);
    }

    const seconds = $('#secondsLeft', root);
    if (seconds) seconds.textContent = String(secondsLeft);

    if (secondsLeft > 0 && secondsLeft <= 5 && secondsLeft !== lastCountdown) {
      lastCountdown = secondsLeft;
      sound.countdown(secondsLeft);
    }

    animationFrame = requestAnimationFrame(updateTimer);
  }

  main?.addEventListener('click', (event) => {
    const leave = event.target.closest('#leaveBtn');
    if (leave) {
      socket?.send({ type: 'leave' });
      socket?.close();
      clearPlayer(code);
      location.hash = '#/';
      return;
    }

    const answer = event.target.closest('[data-choice]');
    if (!answer || !state || state.phase !== 'question') return;
    if (state.you?.answer !== null && state.you?.answer !== undefined) return;

    const choice = Number(answer.dataset.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice > 3) return;

    sound.unlock();
    sound.click();
    socket?.send({ type: 'answer', choice });

    state.you = { ...(state.you ?? {}), answer: choice };
    signature = '';
    render(state);
  });

  connect();
  animationFrame = requestAnimationFrame(updateTimer);

  return () => {
    cancelAnimationFrame(animationFrame);
    stopWheel($('#playerWheel', main));
    socket?.close();
  };
}
