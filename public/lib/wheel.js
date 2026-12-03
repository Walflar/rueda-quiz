const SEGMENTS = 8;
const SEGMENT_DEGREES = 360 / SEGMENTS;

function normalize(angle) {
  return ((angle % 360) + 360) % 360;
}

/**
 * Anima la ruleta con una desaceleración real (fricción), tics sincronizados
 * con cada segmento que pasa por el puntero y un aterrizaje exacto.
 *
 * Se usa requestAnimationFrame en lugar de una transición CSS para que la
 * animación funcione también cuando el sistema tiene activado "reducir
 * movimiento" (en ese caso se dan menos vueltas y no se aplica desenfoque).
 */
export function animateWheel(element, options = {}) {
  if (!element) return Promise.resolve(0);

  const {
    targetIndex = 0,
    duration = 4600,
    from = 0,
    onTick,
    onLand,
  } = options;

  cancelAnimationFrame(element.__wheelFrame ?? 0);
  element.__wheelFrame = 0;

  const wrap = element.closest('.wheel-wrap');
  const pointer = wrap?.querySelector('.wheel-pointer') ?? null;
  const spokes = Array.from(element.querySelectorAll('.wheel-spoke'));

  const reduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const targetCenter = targetIndex * SEGMENT_DEGREES + SEGMENT_DEGREES / 2;
  const desired = normalize(360 - targetCenter);

  let delta = desired - normalize(from);
  if (delta < 0) delta += 360;
  if (delta < 0.5) delta += 360;

  const seconds = Math.max(0.9, duration / 1000);
  const turns = Math.max(1, Math.min(reduced ? 4 : 6, Math.round(duration / 760)));
  const total = turns * 360 + delta;

  spokes.forEach((spoke) => spoke.classList.remove('winner'));
  wrap?.classList.remove('landed');
  wrap?.classList.add('is-spinning');

  const started = performance.now();
  let lastBoundary = -1;
  let lastTickAt = 0;
  let knock = null;

  return new Promise((resolve) => {
    const finish = () => {
      const finalAngle = from + total;
      element.style.transform = `rotate(${finalAngle}deg)`;
      element.style.filter = '';
      element.__wheelFrame = 0;
      wrap?.classList.remove('is-spinning');
      wrap?.classList.add('landed');
      window.setTimeout(() => wrap?.classList.remove('landed'), 900);
      spokes[targetIndex]?.classList.add('winner');

      if (pointer && !reduced) {
        pointer.animate(
          [
            { transform: 'translateX(-50%) rotate(0deg)' },
            { transform: 'translateX(-50%) rotate(-10deg)' },
            { transform: 'translateX(-50%) rotate(0deg)' },
          ],
          { duration: 420, easing: 'cubic-bezier(0.2, 0.9, 0.2, 1)' },
        );
      }

      onLand?.(finalAngle);
      resolve(finalAngle);
    };

    const frame = (now) => {
      const t = Math.min(1, (now - started) / duration);
      // Fricción: arranca rápido y frena con una cola larga.
      const eased = 1 - Math.pow(1 - t, 3);
      const angle = from + total * eased;

      element.style.transform = `rotate(${angle}deg)`;

      const speed = (3 * total * Math.pow(1 - t, 2)) / seconds;
      if (!reduced) {
        const blur = Math.min(1.7, speed / 950);
        element.style.filter = blur > 0.08 ? `blur(${blur.toFixed(2)}px)` : '';
      }

      const underPointer = normalize(-angle);
      const boundary = Math.floor(underPointer / SEGMENT_DEGREES);
      let ticked = false;

      if (boundary !== lastBoundary && now - lastTickAt >= 52) {
        lastBoundary = boundary;
        lastTickAt = now;
        ticked = true;
        onTick?.(speed, t);
      }

      if (!reduced && pointer && speed < 620 && ticked) {
        knock?.cancel();
        knock = pointer.animate(
          [
            { transform: 'translateX(-50%) rotate(0deg)' },
            { transform: 'translateX(-50%) rotate(-6deg)' },
            { transform: 'translateX(-50%) rotate(0deg)' },
          ],
          { duration: 100, easing: 'ease-out' },
        );
      }

      if (t < 1) {
        element.__wheelFrame = requestAnimationFrame(frame);
      } else {
        finish();
      }
    };

    element.__wheelFrame = requestAnimationFrame(frame);
  });
}

export function stopWheel(element) {
  if (!element) return;
  cancelAnimationFrame(element.__wheelFrame ?? 0);
  element.__wheelFrame = 0;
  element.style.filter = '';
  element.closest('.wheel-wrap')?.classList.remove('is-spinning');
}
