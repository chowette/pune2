import './cursor.css';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MOVE_THRESHOLD = 1;
const TURN_RATE = 12;
export const CURSOR_IDLE_MS = 2000;

/** Ease toward the movement direction, using the shortest arc. dt is in seconds. */
export function nextCursorAngle(
  angle: number, dx: number, dy: number, dt: number, reducedMotion = false,
): number {
  if (Math.hypot(dx, dy) < MOVE_THRESHOLD) return angle;
  const target = Math.atan2(dy, dx);
  const difference = Math.atan2(Math.sin(target - angle), Math.cos(target - angle));
  return angle + difference * (reducedMotion ? 1 : 1 - Math.exp(-TURN_RATE * Math.max(0, dt)));
}

export interface Cursor {
  setMatchMode(match: boolean): void;
  dispose(): void;
}

/** Mount once at boot; the caller switches match mode and disposes on pagehide. */
export function createCursor(rootDocument: Document = document): Cursor {
  const window = rootDocument.defaultView ?? (() => {
    throw new Error('Cursor requires a document with a window');
  })();
  const root = rootDocument.documentElement;
  const svg = rootDocument.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'mouse-cursor');
  svg.setAttribute('viewBox', '-20 -12 40 24');
  svg.setAttribute('aria-hidden', 'true');
  const trail = rootDocument.createElementNS(SVG_NS, 'path');
  trail.setAttribute('class', 'mouse-cursor__trail');
  trail.setAttribute('d', 'M -19 0 L -5 0');
  const arrow = rootDocument.createElementNS(SVG_NS, 'path');
  arrow.setAttribute('class', 'mouse-cursor__arrow');
  arrow.setAttribute('d', 'M 14 0 L -7 -9 L -3 0 L -7 9 Z');
  svg.append(trail, arrow);
  rootDocument.body.append(svg);

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let active = true;
  let hasPosition = false;
  let matchMode = false;
  let disposed = false;
  let x = 0;
  let y = 0;
  let angle = 0;
  let dx = 0;
  let dy = 0;
  let frame: number | undefined;
  let lastFrame: number | undefined;
  let idleTimer: number | undefined;
  svg.style.visibility = 'hidden';
  root.setAttribute('data-cursor', 'custom');

  function clearIdle(): void {
    if (idleTimer !== undefined) window.clearTimeout(idleTimer);
    idleTimer = undefined;
  }

  function resetIdle(): void {
    clearIdle();
    if (matchMode && active) {
      idleTimer = window.setTimeout(() => {
        idleTimer = undefined;
        svg.style.visibility = 'hidden';
      }, CURSOR_IDLE_MS);
    }
  }

  function cancelFrame(): void {
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    lastFrame = undefined;
  }

  function render(time: number): void {
    frame = undefined;
    const dt = lastFrame === undefined ? 1 / 60 : (time - lastFrame) / 1000;
    lastFrame = time;
    angle = nextCursorAngle(angle, dx, dy, dt, motion.matches);
    svg.style.transform = `translate(${x}px, ${y}px) rotate(${angle}rad) translate(-34px, -12px)`;
    const target = Math.atan2(dy, dx);
    const remaining = Math.atan2(Math.sin(target - angle), Math.cos(target - angle));
    if (Math.hypot(dx, dy) >= MOVE_THRESHOLD && Math.abs(remaining) > 0.001) {
      frame = window.requestAnimationFrame(render);
    } else {
      lastFrame = undefined;
    }
  }

  function deactivate(): void {
    active = false;
    hasPosition = false;
    root.removeAttribute('data-cursor');
    svg.style.visibility = 'hidden';
    clearIdle();
    cancelFrame();
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.pointerType !== 'mouse') deactivate();
  }

  function onPointerMove(event: PointerEvent): void {
    if (event.pointerType !== 'mouse') {
      deactivate();
      return;
    }
    active = true;
    root.setAttribute('data-cursor', 'custom');
    const moveX = hasPosition ? event.clientX - x : (event.movementX ?? 0);
    const moveY = hasPosition ? event.clientY - y : (event.movementY ?? 0);
    x = event.clientX;
    y = event.clientY;
    hasPosition = true;
    if (Math.hypot(moveX, moveY) >= MOVE_THRESHOLD) {
      dx = moveX;
      dy = moveY;
    }
    svg.style.visibility = 'visible';
    resetIdle();
    if (frame === undefined) frame = window.requestAnimationFrame(render);
  }

  rootDocument.addEventListener('pointerdown', onPointerDown);
  rootDocument.addEventListener('pointermove', onPointerMove);
  return {
    setMatchMode(match) {
      if (disposed) return;
      matchMode = match;
      if (!match && active && hasPosition) svg.style.visibility = 'visible';
      resetIdle();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rootDocument.removeEventListener('pointerdown', onPointerDown);
      rootDocument.removeEventListener('pointermove', onPointerMove);
      clearIdle();
      cancelFrame();
      root.removeAttribute('data-cursor');
      svg.remove();
    },
  };
}
