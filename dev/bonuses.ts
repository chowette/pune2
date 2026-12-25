import { createRenderer } from '../src/render';
import type { RenderLook } from '../src/render/types';
import { BONUS_KINDS } from '../src/sim/bonuses/types';
import { BONUS_DURATION_TICKS } from '../src/sim/bonuses/constants';
import { HEAD_RADIUS, TICK_RATE, TRAIL_WIDTH } from '../src/sim/constants';
import { createMatch } from '../src/sim/match';
import type { SimEvent } from '../src/sim/types';

const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
const status = document.querySelector<HTMLElement>('#status')!;
const params = new URLSearchParams(location.search);
if (params.has('no-webgpu')) Object.defineProperty(navigator, 'gpu', { value: undefined });
const point = (x: number, y: number) => ({ x, y, z: 0 });

function fixture(round: number) {
  const state = createMatch({
    arenaMode: 'walls', obstacles: false, arenaWidth: 800, arenaHeight: 520,
    startMode: 'toward-center', aimDurationTicks: 3 * TICK_RATE,
    bonuses: { enabled: true, kinds: [...BONUS_KINDS] },
    slots: [
      { active: true, name: 'Thick', color: '#ec54ad', binding: { kind: 'key', left: 'KeyA', right: 'KeyD' } },
      { active: true, name: 'Thin', color: '#57c5fa', binding: { kind: 'key', left: 'ArrowLeft', right: 'ArrowRight' } },
    ],
  }, 42);
  state.round = round;
  state.phase = 'running';
  state.pickups = [
    { id: 1, kind: 'fast', position: point(290, 260) },
    { id: 2, kind: 'slow', position: point(400, 260) },
    { id: 3, kind: 'clear-board', position: point(510, 260) },
  ];
  state.worms[0].effects = [
    ...BONUS_KINDS.slice(0, 5).map((kind) => ({ kind, ticksLeft: BONUS_DURATION_TICKS })),
    { kind: 'thick', ticksLeft: BONUS_DURATION_TICKS / 2 },
  ];
  state.worms[1].effects = BONUS_KINDS.slice(5).map((kind) => ({
    kind, ticksLeft: BONUS_DURATION_TICKS * 0.75,
  }));
  return state;
}

try {
  const renderer = await createRenderer(canvas);
  let look: RenderLook = params.get('look') === 'oldschool' ? 'oldschool' : 'neon';
  let state = fixture(1);
  let clears = 0;
  let clearRequested = false;
  let events: SimEvent[] = [];
  function layRibbons(): void {
    for (const worm of state.worms) {
      const factor = worm.slot === 0 ? 6 : 1 / 3;
      const from = point(155 + clears * 38, worm.slot === 0 ? 155 : 365);
      worm.position = point(595 - clears * 38, from.y);
      worm.width = TRAIL_WIDTH * factor;
      worm.headRadius = HEAD_RADIUS * factor;
      state.trails.push({ from, to: worm.position, owner: worm.slot, stroke: clears, tick: state.tick, width: worm.width });
    }
  }
  layRibbons();
  renderer.setLook(look);
  document.querySelector('#look')!.addEventListener('click', () => {
    look = look === 'neon' ? 'oldschool' : 'neon';
    renderer.setLook(look);
  });
  document.querySelector('#clear')!.addEventListener('click', () => { clearRequested = true; });
  document.querySelector('#reset')!.addEventListener('click', () => {
    state = fixture(state.round + 1);
    clears = 0;
    clearRequested = false;
    layRibbons();
  });

  let lastTick = 0;
  let lastPickup = -1;
  function frame(now: number): void {
    const tick = Math.floor(now * TICK_RATE / 1000);
    state.tick += tick - lastTick;
    lastTick = tick;
    if (clearRequested) {
      clearRequested = false;
      if (clears < 2) {
        clears += 1;
        state.clearedBeforeTick = state.tick + 1;
        events = [{ type: 'pickup', tick: state.tick, worm: 0, kind: 'clear-board', targets: [0, 1], position: point(510, 260) }];
      }
    } else if (clears === 1 && state.tick >= state.clearedBeforeTick &&
               state.trails.at(-1)!.tick < state.clearedBeforeTick) {
      layRibbons();
    }
    const pickupCycle = Math.floor(now / 2200);
    if (pickupCycle !== lastPickup && events.length === 0) {
      lastPickup = pickupCycle;
      events = [{ type: 'pickup', tick: state.tick, worm: 0, kind: 'thick', targets: [1], position: point(400, 260) }];
    }
    renderer.render(state, state, 1, events);
    events = [];
    status.textContent = `${look} · ${clears}/2 clears`;
    document.body.dataset.ready = 'true';
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.addEventListener('pagehide', () => renderer.dispose(), { once: true });
} catch (error) {
  status.textContent = `Renderer failed: ${error}`;
  document.body.dataset.ready = 'error';
  console.error(error);
}
