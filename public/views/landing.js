import { createGame } from '../lib/api.js';
import { setHostToken } from '../lib/store.js';
import { $, showToast } from '../lib/dom.js';
import { sound } from '../lib/sound.js';

export function renderLanding(root) {
  root.innerHTML = `
    <main class="landing">
      <div class="landing-inner">
        <div class="eyebrow">Concurso familiar · Hasta 7 jugadores</div>
        <h1 class="logo-title">Rueda<span>Quiz</span></h1>
        <div class="landing-wheel" aria-hidden="true">🎯</div>
        <p class="landing-sub">
          El concurso de preguntas con ruleta, sala por QR y preguntas nuevas generadas con
          inteligencia artificial. La televisión marca el ritmo y cada móvil es un pulsador.
        </p>

        <div class="landing-cards">
          <section class="card">
            <h2>🎬 Soy el anfitrión</h2>
            <p>Crea una sala, ponla en la televisión o el portátil y deja que los móviles entren con el QR. Tú también puedes jugar desde tu móvil.</p>
            <button class="btn btn-gold btn-lg btn-block" id="createGame" type="button">
              Crear partida
            </button>
          </section>

          <section class="card">
            <h2>📱 Voy a jugar</h2>
            <p>Introduce el código de 6 caracteres que aparece en la pantalla principal.</p>
            <form class="join-row" id="joinForm" autocomplete="off">
              <input
                class="input input-code"
                id="joinCode"
                inputmode="text"
                maxlength="6"
                placeholder="ABC123"
                aria-label="Código de sala"
              />
              <button class="btn btn-purple" type="submit">Entrar</button>
            </form>
          </section>
        </div>

        <p class="landing-foot">
          Sin instalar nada · Preguntas con IA · Modo competitivo y cooperativo
        </p>
      </div>
    </main>
  `;

  const createButton = $('#createGame', root);
  createButton?.addEventListener('click', async () => {
    sound.unlock();
    createButton.disabled = true;
    createButton.textContent = 'Creando sala…';
    try {
      const game = await createGame();
      setHostToken(game.code, game.hostToken);
      location.hash = `#/sala/${game.code}`;
    } catch (error) {
      showToast(error.message || 'No se pudo crear la partida', 'error');
      createButton.disabled = false;
      createButton.textContent = 'Crear partida';
    }
  });

  const form = $('#joinForm', root);
  const input = $('#joinCode', root);

  input?.addEventListener('input', () => {
    input.value = input.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
  });

  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = input.value.trim().toUpperCase();
    if (code.length !== 6) {
      showToast('El código debe tener 6 caracteres', 'error');
      input.focus();
      return;
    }
    sound.unlock();
    location.hash = `#/jugar/${code}`;
  });
}
