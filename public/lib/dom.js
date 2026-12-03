export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

let toastTimer = 0;

export function showToast(message, type = 'info', ms = 3400) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.className = `toast show ${type}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.className = 'toast';
  }, ms);
}

export function ranking(players) {
  return [...players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.name.localeCompare(b.name, 'es');
  });
}

export function remainingMs(state, offset) {
  if (!state?.roundEndsAt) return 0;
  return Math.max(0, state.roundEndsAt - (Date.now() + offset));
}

export function categoryInfo(name) {
  return (
    window.__CATEGORIES__?.find((item) => item.name === name) ?? {
      name: name || 'Categoría',
      color: '#ffd166',
      icon: '🎲',
    }
  );
}
