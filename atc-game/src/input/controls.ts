import type { Vec2 } from '../sim/geo';
import type { SimClock } from '../sim/clock';
import type { ScopeView } from '../render/view';

export const TIME_SCALES = [1, 2, 4, 8, 16];

export interface ControlHandlers {
  clock: SimClock;
  /** The view the mouse acts on (radar or ground, whichever is showing). */
  view(): ScopeView;
  canvas: HTMLCanvasElement;
  onPick(screen: Vec2): void;
  onToggleView(): void;
}

function isTyping(e: Event): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

/**
 * Keyboard and mouse for the scope. Space is deliberately left free for the
 * voice module's push-to-talk. No pilot instructions are typed here.
 */
export function attachControls(h: ControlHandlers): void {
  const { clock, canvas } = h;

  const togglePause = () => (clock.paused = !clock.paused);
  const faster = () => {
    const i = TIME_SCALES.indexOf(clock.timeScale);
    clock.timeScale = TIME_SCALES[Math.min(TIME_SCALES.length - 1, i + 1)];
  };
  const slower = () => {
    const i = TIME_SCALES.indexOf(clock.timeScale);
    clock.timeScale = TIME_SCALES[Math.max(0, i - 1)];
  };
  document.getElementById('btn-pause')?.addEventListener('click', togglePause);
  document.getElementById('btn-faster')?.addEventListener('click', faster);
  document.getElementById('btn-slower')?.addEventListener('click', slower);
  document.getElementById('btn-view')?.addEventListener('click', () => h.onToggleView());

  window.addEventListener('keydown', (e) => {
    if (isTyping(e)) return;
    if (e.key === 'p' || e.key === 'P') {
      togglePause();
    } else if (e.key === ']') {
      faster();
    } else if (e.key === '[') {
      slower();
    } else if (e.key === 'Home') {
      h.view().reset();
    } else if (e.key === 'g' || e.key === 'G') {
      h.onToggleView();
    } else {
      return;
    }
    e.preventDefault();
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      h.view().zoom(e.deltaY > 0 ? 1.1 : 1 / 1.1, { x: e.clientX - r.left, y: e.clientY - r.top });
    },
    { passive: false },
  );

  let drag: { start: Vec2; last: Vec2; moved: boolean } | undefined;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { start: { x: e.clientX, y: e.clientY }, last: { x: e.clientX, y: e.clientY }, moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.last.x;
    const dy = e.clientY - drag.last.y;
    if (Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y) > 4) drag.moved = true;
    if (drag.moved) {
      const view = h.view();
      const s = view.pxPerNm;
      view.center = { x: view.center.x - dx / s, y: view.center.y + dy / s };
    }
    drag.last = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved) {
      const r = canvas.getBoundingClientRect();
      h.onPick({ x: e.clientX - r.left, y: e.clientY - r.top });
    }
    drag = undefined;
  });
}
