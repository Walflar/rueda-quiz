import { renderLanding } from './views/landing.js';
import { renderHost } from './views/host.js';
import { renderPlayer } from './views/player.js';
import { escapeHtml } from './lib/dom.js';

const app = document.getElementById('app');
let cleanup = null;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  return { parts, params: new URLSearchParams(queryPart || '') };
}

function notFound() {
  app.innerHTML = `
    <main class="landing">
      <div class="landing-inner">
        <div class="eyebrow">RUEDA QUIZ</div>
        <h1 class="logo-title">Rueda<span>Quiz</span></h1>
        <div class="card" style="max-width:520px;text-align:center;justify-items:center">
          <h2>Página no encontrada</h2>
          <p>La dirección no existe o ha cambiado.</p>
          <a class="btn btn-gold" href="#/">Volver al inicio</a>
        </div>
      </div>
    </main>`;
}

async function route() {
  if (cleanup) {
    try {
      cleanup();
    } catch {
      // La vista anterior ya podía estar cerrada.
    }
    cleanup = null;
  }

  app.innerHTML = '';

  const { parts, params } = parseHash();

  try {
    if (parts.length === 0) {
      renderLanding(app);
      return;
    }

    if (parts[0] === 'sala' && parts[1]) {
      cleanup = await renderHost(app, parts[1].toUpperCase(), params);
      return;
    }

    if (parts[0] === 'jugar' && parts[1]) {
      cleanup = await renderPlayer(app, parts[1].toUpperCase(), params);
      return;
    }

    notFound();
  } catch (error) {
    console.error(error);
    app.innerHTML = `
      <main class="landing">
        <div class="landing-inner">
          <div class="card" style="max-width:520px;text-align:center;justify-items:center">
            <h2>Algo ha fallado</h2>
            <p>${escapeHtml(error?.message || 'Error inesperado')}</p>
            <a class="btn btn-gold" href="#/">Volver al inicio</a>
          </div>
        </div>
      </main>`;
  }
}

window.addEventListener('hashchange', route);
route();
