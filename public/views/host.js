import { RoomSocket } from '../lib/ws.js';
import { checkGame } from '../lib/api.js';
import { getHostToken, setHostToken } from '../lib/store.js';
import {
  $,
  escapeHtml,
  showToast,
  ranking,
  remainingMs,
  categoryInfo,
} from '../lib/dom.js';
import { CATEGORIES, SEGMENT_DEGREES } from '../lib/categories.js';
import { qrSvg } from '../lib/qr.js';
import { sound, toggleMuted, isMuted } from '../lib/sound.js';
import { animateWheel, stopWheel } from '../lib/wheel.js';
import { burst } from '../lib/confetti.js';
import { computeAwards } from '../lib/awards.js';

const LETTERS = ['A', 'B', 'C', 'D'];
const AVATARS = ['🦊', '🐼', '🐸', '🦁', '🐙', '🦄', '🐯', '🐨', '🐵', '🦉', '🐳', '🐝'];

function optionTag(value, label, current) {
  return `<option value="${value}" ${String(value) === String(current) ? 'selected' : ''}>${label}</option>`;
}

function errorScreen(root, title, message) {
  root.innerHTML = `
    <main class="landing">
      <div class="landing-inner">
        <div class="eyebrow">RUEDA QUIZ</div>
        <h1 class="logo-title">Rueda<span>Quiz</span></h1>
        <div class="card" style="max-width:560px;text-align:center;justify-items:center">
          <h2>${escapeHtml(title)}</h2>
          <p>${escapeHtml(message)}</p>
          <a class="btn btn-gold" href="#/">Volver al inicio</a>
        </div>
      </div>
    </main>
  `;
}

export async function renderHost(root, code, params) {
  const urlToken = params.get('t');
  if (urlToken) {
    setHostToken(code, urlToken);
    history.replaceState(null, '', `#/sala/${code}`);
  }

  const token = urlToken || getHostToken(code);
  if (!token) {
    errorScreen(
      root,
      'Esta pantalla es del anfitrión',
      'Abre la partida desde el navegador donde la creaste, o crea una sala nueva.',
    );
    return () => {};
  }

  const info = await checkGame(code).catch(() => ({ exists: true }));
  if (info.exists === false) {
    errorScreen(root, 'Sala no encontrada', 'Ese código no existe o la partida ya se ha cerrado.');
    return () => {};
  }

  root.innerHTML = `
    <div class="host-screen">
      <header class="topbar">
        <div class="brand">Rueda <span>Quiz</span></div>
        <div class="pill" id="roundPill"><strong>Lobby</strong></div>
        <div class="pill" id="modePill">Competitivo</div>
        <div class="spacer"></div>
        <button class="pill" id="muteBtn" type="button" title="Activar o desactivar sonido">🔊 Sonido</button>
        <div class="pill" id="connPill">
          <span class="dot connecting" id="connDot"></span>
          <span id="connText">Conectando</span>
        </div>
      </header>

      <main class="stage">
        <section class="stage-left">
          <div class="wheel-wrap">
            <div class="wheel-pointer"></div>
            <div class="wheel" id="wheel">
              <div class="wheel-face"></div>
              <div class="wheel-labels" id="wheelLabels"></div>
              <div class="wheel-hub">🎯</div>
            </div>
          </div>
          <div class="category-banner" id="categoryBanner">Sala de espera</div>
        </section>
        <section class="stage-right panel" id="panel"></section>
      </main>

      <footer class="players-bar" id="playersBar"></footer>
    </div>

    <div class="modal" id="hostPlayModal" hidden>
      <div class="modal-card">
        <div class="modal-head">
          <h2>Jugar también</h2>
          <button class="modal-close" data-action="closeHostPlay" type="button" aria-label="Cerrar">✕</button>
        </div>
        <p class="player-note">
          Elige avatar y nombre. Después abre el mando en tu móvil y responde desde ahí:
          la televisión seguirá mostrando el juego.
        </p>
        <div class="avatar-picker" id="hostAvatarPicker">
          ${AVATARS.map(
            (option) =>
              `<button class="avatar-option" data-host-avatar="${option}" type="button">${option}</button>`,
          ).join('')}
        </div>
        <div class="field">
          <label for="hostPlayerName">Tu nombre</label>
          <input
            class="input"
            id="hostPlayerName"
            maxlength="14"
            placeholder="Ej. Carlos"
            autocomplete="nickname"
          />
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-action="closeHostPlay" type="button">Cancelar</button>
          <button class="btn btn-gold" data-action="confirmHostPlay" type="button">Entrar a jugar</button>
        </div>
      </div>
    </div>
  `;

  const wheel = $('#wheel', root);
  const labels = $('#wheelLabels', root);
  const panel = $('#panel', root);
  const playersBar = $('#playersBar', root);
  const playModal = $('#hostPlayModal', root);
  const hostNameInput = $('#hostPlayerName', root);
  let hostAvatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];

  function paintHostAvatars() {
    root.querySelectorAll('[data-host-avatar]').forEach((element) => {
      element.classList.toggle('active', element.dataset.hostAvatar === hostAvatar);
    });
  }
  paintHostAvatars();

  if (labels) {
    labels.innerHTML = CATEGORIES.map(
      (category, index) => `
        <div class="wheel-spoke" style="--angle:${index * SEGMENT_DEGREES + SEGMENT_DEGREES / 2}deg">
          <span>${category.icon}<br />${category.name}</span>
        </div>`,
    ).join('');
  }

  const settings = {
    mode: 'competitive',
    difficulty: 'media',
    rounds: 8,
    seconds: 20,
  };

  let state = null;
  let offset = 0;
  let wheelRotation = 0;
  let lastSpunRound = 0;
  let lastSoundKey = '';
  let lastPhase = '';
  let lastCountdown = -1;
  let panelSignature = '';
  let animationFrame = 0;

  const socket = new RoomSocket({
    code,
    role: 'host',
    token,
    onStatus: setStatus,
    onState: (next) => {
      state = next;
      offset = next.serverNow - Date.now();
      render(next);
    },
    onError: (message) => showToast(message.message || 'Error en la sala', 'error'),
  });

  function setStatus(status) {
    const dot = $('#connDot', root);
    const text = $('#connText', root);
    if (dot) dot.className = `dot ${status}`;
    if (text) {
      text.textContent =
        status === 'online' ? 'En directo' : status === 'connecting' ? 'Conectando' : 'Reconectando';
    }
  }

  function render(next) {
    const roundPill = $('#roundPill', root);
    if (roundPill) {
      roundPill.innerHTML =
        next.phase === 'lobby'
          ? '<strong>Lobby</strong>'
          : `<strong>Ronda ${next.round}</strong> / ${next.totalRounds}`;
    }

    const modePill = $('#modePill', root);
    if (modePill) {
      modePill.textContent = next.mode === 'cooperative' ? 'Cooperativo' : 'Competitivo';
    }

    const banner = $('#categoryBanner', root);
    if (banner) {
      if (next.phase === 'spinning') {
        banner.textContent = 'La ruleta decide…';
      } else if (next.category) {
        const category = categoryInfo(next.category);
        banner.textContent = `${category.icon} ${category.name}`;
      } else {
        banner.textContent = 'Sala de espera';
      }
    }

    if (next.phase === 'spinning' && next.round !== lastSpunRound) {
      lastSpunRound = next.round;
      spinWheel(next);
    }

    if (next.hostPlayer && playModal && !playModal.hidden) {
      closeHostPlay();
    }

    renderPlayers(next);
    renderPanel(next);
    playPhaseSound(next);
    updateTimer();
  }

  function openHostPlay() {
    if (!playModal) return;
    playModal.hidden = false;
    paintHostAvatars();
    hostNameInput?.focus();
  }

  function closeHostPlay() {
    if (playModal) playModal.hidden = true;
  }

  function confirmHostPlay() {
    const name = hostNameInput?.value.trim().replace(/\s+/g, ' ') ?? '';
    if (name.length < 2) {
      showToast('Escribe un nombre de al menos 2 caracteres', 'error');
      hostNameInput?.focus();
      return;
    }
    sound.unlock();
    socket.send({ type: 'hostJoin', name, avatar: hostAvatar });
  }

  function spinWheel(next) {
    if (!wheel) return;

    const end = next.spinEndsAt ?? Date.now() + 4800;
    const duration = Math.max(1400, end - (Date.now() + offset) - 120);

    sound.spin();
    animateWheel(wheel, {
      targetIndex: next.wheelIndex,
      duration,
      from: wheelRotation,
      onTick: (speed) => sound.tick(speed),
      onLand: (finalAngle) => {
        wheelRotation = finalAngle;
        sound.land();
      },
    }).then((finalAngle) => {
      wheelRotation = finalAngle;
    });
  }

  function playPhaseSound(next) {
    const key = `${next.phase}:${next.round}`;
    if (key === lastSoundKey) return;
    if (next.phase === 'question') {
      if (next.round === 1) sound.start();
      else sound.roundStart();
    }
    if (next.phase === 'reveal') {
      const anyCorrect = next.players.some((player) => player.answer === next.correctIndex);
      if (anyCorrect) sound.correct();
      else sound.wrong();
    }
    if (next.phase === 'finished') {
      sound.finish();
      burst();
    }
    lastSoundKey = key;
    lastPhase = next.phase;
  }

  function renderPlayers(next) {
    if (!playersBar) return;
    // En el lobby los jugadores ya se ven en el panel; la barra inferior se
    // reserva para la partida y así la pantalla cabe sin scroll.
    if (next.phase === 'lobby') {
      playersBar.hidden = true;
      playersBar.innerHTML = '';
      return;
    }
    playersBar.hidden = false;
    if (!next.players.length) {
      playersBar.innerHTML = '<div class="empty-slot">Los jugadores aparecerán aquí…</div>';
      return;
    }
    playersBar.innerHTML = next.players
      .map(
        (player) => `
        <div class="player-chip ${player.connected ? '' : 'offline'} ${player.answered ? 'answered' : ''}">
          <span class="avatar">${player.avatar}</span>
          <div class="meta">
            <span class="name">${escapeHtml(player.name)}${player.isHost ? ' 👑' : ''}</span>
            <span class="score">${player.score} pts</span>
          </div>
          ${player.streak >= 2 ? `<span class="chip-streak" title="Racha de ${player.streak}">🔥${player.streak}</span>` : ''}
          ${player.answered ? '<span class="ready-dot"></span>' : ''}
        </div>`,
      )
      .join('');
  }

  function renderPanel(next) {
    const signature = [
      next.phase,
      next.round,
      next.question?.text ?? '',
      next.players.length,
      next.hostPlayer?.id ?? '',
      next.hostPlayer?.connected ? 1 : 0,
      next.players
        .map((player) => `${player.id}:${player.answered ? 1 : 0}:${player.points}:${player.connected ? 1 : 0}:${player.streak ?? 0}`)
        .join('|'),
    ].join('::');

    if (signature === panelSignature) {
      updateAnsweredCount(next);
      return;
    }
    panelSignature = signature;

    switch (next.phase) {
      case 'lobby':
        panel.innerHTML = lobbyMarkup(next);
        break;
      case 'spinning':
        panel.innerHTML = `
          <div class="panel-head">
            <div class="panel-kicker">Ronda ${next.round} de ${next.totalRounds}</div>
          </div>
          <h2 class="question-text">La ruleta está girando…</h2>
          <p class="player-note">Que la suerte elija la categoría de esta ronda.</p>
          <div class="timer"><div class="timer-fill" style="width: 100%"></div></div>
        `;
        break;
      case 'loading':
        panel.innerHTML = `
          <div class="panel-head">
            <div class="panel-kicker">Ronda ${next.round} de ${next.totalRounds}</div>
            <div class="answered-count">${escapeHtml(next.category ?? '')}</div>
          </div>
          <div class="big-emoji">🧠</div>
          <h2 class="question-text">Preparando pregunta…</h2>
          <p class="player-note">El motor de preguntas está creando contenido nuevo.</p>
        `;
        break;
      case 'question':
        panel.innerHTML = questionMarkup(next, false);
        break;
      case 'reveal':
        panel.innerHTML = questionMarkup(next, true);
        break;
      case 'finished':
        panel.innerHTML = finishedMarkup(next);
        break;
    }

    updateAnsweredCount(next);
  }

  function lobbyMarkup(next) {
    const playUrl = `${location.origin}/#/jugar/${next.code}`;
    const slots = Array.from({ length: 7 }, (_, index) => {
      const player = next.players[index];
      if (!player) {
        return `<div class="empty-slot">＋ Esperando jugador ${index + 1}</div>`;
      }
      return `
        <div class="lobby-player">
          <span class="avatar">${player.avatar}</span>
          <span class="name">${escapeHtml(player.name)}${player.isHost ? ' 👑' : ''}</span>
          <button class="remove" data-action="kick" data-player-id="${player.id}" title="Expulsar">✕</button>
        </div>`;
    }).join('');

    return `
      ${hostPlayMarkup(next)}
      <div class="lobby-grid">
        <div class="code-box">
          <div class="code-label">Código de sala</div>
          <button class="code-value" data-action="copyCode" title="Copiar código" style="background:none;border:0;color:inherit;padding:0">
            ${next.code}
          </button>
          <div class="qr">${qrSvg(playUrl)}</div>
          <div class="qr-hint">
            Escanea el QR para jugar<br />
            <strong>${escapeHtml(location.host)}/#/jugar/${next.code}</strong>
          </div>
          <button class="btn btn-ghost btn-block" data-action="copyScreen" type="button">
            Copiar enlace de la TV
          </button>
        </div>

        <div style="display:grid;gap:14px">
          <div class="field">
            <span class="label">Jugadores (${next.players.length}/7)</span>
            <div class="lobby-players compact">${slots}</div>
          </div>

          <div class="settings">
            <div class="field">
              <label for="setMode">Modo</label>
              <select class="select" id="setMode">
                ${optionTag('competitive', 'Competitivo', settings.mode)}
                ${optionTag('cooperative', 'Cooperativo', settings.mode)}
              </select>
            </div>
            <div class="field">
              <label for="setDifficulty">Dificultad</label>
              <select class="select" id="setDifficulty">
                ${optionTag('facil', 'Fácil', settings.difficulty)}
                ${optionTag('media', 'Media', settings.difficulty)}
                ${optionTag('dificil', 'Difícil', settings.difficulty)}
              </select>
            </div>
            <div class="field">
              <label for="setRounds">Rondas</label>
              <select class="select" id="setRounds">
                ${optionTag(2, '2 rondas (rápida)', settings.rounds)}
                ${optionTag(5, '5 rondas', settings.rounds)}
                ${optionTag(8, '8 rondas', settings.rounds)}
                ${optionTag(10, '10 rondas', settings.rounds)}
                ${optionTag(12, '12 rondas', settings.rounds)}
              </select>
            </div>
            <div class="field">
              <label for="setSeconds">Tiempo</label>
              <select class="select" id="setSeconds">
                ${optionTag(10, '10 segundos', settings.seconds)}
                ${optionTag(15, '15 segundos', settings.seconds)}
                ${optionTag(20, '20 segundos', settings.seconds)}
                ${optionTag(30, '30 segundos', settings.seconds)}
              </select>
            </div>
          </div>

          <button class="btn btn-gold btn-lg btn-block" data-action="start" ${
            next.players.length ? '' : 'disabled'
          }>
            ${next.players.length ? 'Empezar partida' : 'Esperando jugadores…'}
          </button>
        </div>
      </div>
    `;
  }

  function hostPlayMarkup(next) {
    const hostPlayer = next.hostPlayer;
    if (!hostPlayer) {
      return `
        <div class="host-play">
          <div class="host-play-info">
            <div>
              <strong>¿También quieres jugar?</strong>
              <span class="host-play-sub">Reserva tu sitio y responde desde tu móvil.</span>
            </div>
          </div>
          <button class="btn btn-purple" data-action="hostJoin" type="button">
            🎮 Jugar también
          </button>
        </div>`;
    }

    const controllerUrl = `${location.origin}/#/jugar/${next.code}?p=${encodeURIComponent(
      hostPlayer.token,
    )}`;

    return `
      <div class="host-play is-playing">
        <div class="host-play-info">
          <span class="avatar">${hostPlayer.avatar}</span>
          <div>
            <strong>Estás jugando como ${escapeHtml(hostPlayer.name)} 👑</strong>
            <span class="host-play-sub">
              ${hostPlayer.connected ? 'Mando conectado' : 'Abre el mando en tu móvil'}
            </span>
            <span class="host-play-note">Mando personal: no lo compartas.</span>
          </div>
        </div>
        <div class="qr qr-small">${qrSvg(controllerUrl)}</div>
        <div class="host-play-actions">
          <a class="btn btn-ghost" href="${controllerUrl}" target="_blank" rel="noopener">
            Abrir mando
          </a>
          <button class="remove" data-action="hostLeave" type="button" title="Dejar de jugar">✕</button>
        </div>
      </div>`;
  }

  function questionMarkup(next, reveal) {
    const question = next.question;
    if (!question) return '';

    const options = question.options
      .map((option, index) => {
        let className = 'option';
        if (reveal) {
          if (index === next.correctIndex) className += ' correct';
          else className += ' dim';
        }
        return `
          <div class="${className}">
            <span class="letter">${LETTERS[index]}</span>
            <span>${escapeHtml(option)}</span>
          </div>`;
      })
      .join('');

    const results = reveal
      ? [...next.players]
          .sort((a, b) => b.points - a.points)
          .map((player) => {
            const answer = next.answers?.[player.id];
            const correct = answer === next.correctIndex;
            const answerText =
              answer === null || answer === undefined
                ? 'Sin respuesta'
                : question.options[answer] ?? '—';
            const multiplier = player.multiplier ?? 1;
            const streakTag =
              correct && multiplier > 1
                ? `<span class="streak-tag">x${multiplier}</span>`
                : '';
            return `
              <div class="result-row ${correct ? 'correct' : ''}">
                <span class="avatar">${player.avatar}</span>
                <span class="name">${escapeHtml(player.name)}${player.isHost ? ' 👑' : ''}<br /><small style="color:var(--muted);font-weight:600">${escapeHtml(
                  answerText,
                )}</small></span>
                <span class="pts ${player.points ? '' : 'zero'}">+${player.points}${streakTag}</span>
              </div>`;
          })
          .join('')
      : '';

    return `
      <div class="panel-head">
        <div class="panel-kicker">${reveal ? 'Respuesta correcta' : `Ronda ${next.round} de ${next.totalRounds}`}</div>
        <div class="answered-count" id="answeredCount"></div>
      </div>
      <h2 class="question-text">${escapeHtml(question.text)}</h2>
      <div class="options">${options}</div>
      ${
        reveal
          ? `<div class="explanation">${escapeHtml(next.explanation ?? '')}</div>
             <div class="results-list">${results}</div>
             <button class="btn btn-gold btn-lg btn-block" data-action="next">
               ${next.round >= next.totalRounds ? 'Ver clasificación final' : 'Siguiente ronda'}
             </button>`
          : `<div class="timer"><div class="timer-fill" id="timerFill"></div></div>
             <div class="answered-count"><span id="secondsLeft">${next.secondsPerQuestion}</span> segundos restantes</div>`
      }
    `;
  }

  function finishedMarkup(next) {
    const ranked = ranking(next.players);
    const medals = ['🥇', '🥈', '🥉'];
    const awards = computeAwards(next.players);

    const rows = ranked
      .map(
        (player, index) => `
        <div class="podium-row ${index === 0 ? 'first' : ''}">
          <span class="pos">${medals[index] ?? `${index + 1}º`}</span>
          <span class="avatar">${player.avatar}</span>
          <span class="name">${escapeHtml(player.name)}${player.isHost ? ' 👑' : ''}</span>
          <span class="score">${next.mode === 'cooperative' ? `+${player.score}` : `${player.score} pts`}</span>
        </div>`,
      )
      .join('');

    const awardsMarkup = awards.length
      ? `<div class="awards">
           <div class="awards-title">Premios de la partida</div>
           <div class="awards-grid">
             ${awards
               .map(
                 (award) => `
               <div class="award">
                 <span class="award-icon">${award.icon}</span>
                 <div class="award-copy">
                   <strong>${award.title}</strong>
                   <span>${escapeHtml(award.player.name)} · ${escapeHtml(award.detail)}</span>
                 </div>
               </div>`,
               )
               .join('')}
           </div>
         </div>`
      : '';

    const title =
      next.mode === 'cooperative'
        ? `¡El equipo ha conseguido ${next.teamScore} puntos!`
        : `¡${escapeHtml(ranked[0]?.name ?? 'Nadie')} gana la partida!`;

    return `
      <div class="panel-head">
        <div class="panel-kicker">Fin de la partida</div>
        <div class="pill">${next.mode === 'cooperative' ? 'Cooperativo' : 'Competitivo'}</div>
      </div>
      <h2 class="question-text">${title}</h2>
      <div class="podium">${rows}</div>
      ${awardsMarkup}
      <button class="btn btn-gold btn-lg btn-block" data-action="restart">
        Volver a la sala de espera
      </button>
    `;
  }

  function updateAnsweredCount(next) {
    const counter = $('#answeredCount', root);
    if (!counter || next.phase !== 'question') return;
    const connected = next.players.filter((player) => player.connected).length;
    const answered = next.players.filter(
      (player) => player.connected && player.answered,
    ).length;
    counter.textContent = `${answered}/${connected} respuestas`;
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

  // Eventos del panel (delegación)
  panel?.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === 'start') {
      if (!state?.players.length) {
        showToast('Necesitas al menos un jugador para empezar', 'error');
        return;
      }
      sound.unlock();
      socket.send({
        type: 'start',
        mode: settings.mode,
        difficulty: settings.difficulty,
        rounds: Number(settings.rounds),
        seconds: Number(settings.seconds),
      });
      return;
    }

    if (action === 'next') {
      socket.send({ type: 'next' });
      return;
    }

    if (action === 'restart') {
      socket.send({ type: 'restart' });
      return;
    }

    if (action === 'kick') {
      socket.send({ type: 'kick', playerId: actionEl.dataset.playerId });
      return;
    }

    if (action === 'hostJoin') {
      openHostPlay();
      return;
    }

    if (action === 'hostLeave') {
      socket.send({ type: 'hostLeave' });
      return;
    }

    if (action === 'copyCode') {
      copyText(state?.code ?? code, 'Código copiado');
      return;
    }

    if (action === 'copyScreen') {
      copyText(`${location.origin}/#/sala/${code}?t=${token}`, 'Enlace de la televisión copiado');
    }
  });

  panel?.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.id === 'setMode') settings.mode = target.value;
    if (target.id === 'setDifficulty') settings.difficulty = target.value;
    if (target.id === 'setRounds') settings.rounds = Number(target.value);
    if (target.id === 'setSeconds') settings.seconds = Number(target.value);
  });

  playModal?.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      if (actionEl.dataset.action === 'closeHostPlay') closeHostPlay();
      if (actionEl.dataset.action === 'confirmHostPlay') confirmHostPlay();
      return;
    }
    const avatarEl = event.target.closest('[data-host-avatar]');
    if (avatarEl) {
      hostAvatar = avatarEl.dataset.hostAvatar;
      paintHostAvatars();
      sound.click();
    }
  });

  hostNameInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') confirmHostPlay();
  });

  playModal?.addEventListener('click', (event) => {
    if (event.target === playModal) closeHostPlay();
  });

  $('#muteBtn', root)?.addEventListener('click', () => {
    toggleMuted();
    const button = $('#muteBtn', root);
    if (button) button.textContent = isMuted() ? '🔇 Silencio' : '🔊 Sonido';
  });

  const muteButton = $('#muteBtn', root);
  if (muteButton) muteButton.textContent = isMuted() ? '🔇 Silencio' : '🔊 Sonido';

  socket.connect();
  animationFrame = requestAnimationFrame(updateTimer);

  return () => {
    cancelAnimationFrame(animationFrame);
    stopWheel(wheel);
    socket.close();
  };
}

function copyText(text, successMessage) {
  const done = () => showToast(successMessage, 'success');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => {
      window.prompt('Copia este texto:', text);
    });
    return;
  }
  window.prompt('Copia este texto:', text);
}
