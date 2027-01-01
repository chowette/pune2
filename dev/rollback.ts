import { createGameAudio } from '../src/audio';
import { createRenderer } from '../src/render';
import { createMatch, stepMatch } from '../src/sim/match';
import { createRollbackBuffer } from '../src/sim/rollback';
import { INPUT_LEFT, type SimEvent, type SimState } from '../src/sim/types';
import { createFixture } from './fixtures';

const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
const status = document.querySelector<HTMLElement>('#status')!;
if (new URLSearchParams(location.search).has('no-webgpu')) {
  Object.defineProperty(navigator, 'gpu', { value: undefined });
}

function fixture(): SimState {
  const config = createFixture().config;
  const state = createMatch({
    ...config,
    bonuses: { enabled: true, kinds: ['thick'], spawnIntervalSeconds: 1000 },
  }, 42);
  state.phase = 'running';
  state.worms.forEach((worm, index) => {
    worm.position = { x: 220, y: 200 + index * 160, z: 0 };
    worm.heading = { x: 1, y: 0, z: 0 };
    worm.ticksUntilGap = 1000;
  });
  return state;
}

try {
  const renderer = await createRenderer(canvas);
  const audio = createGameAudio();
  let state: SimState;
  let buffer: ReturnType<typeof createRollbackBuffer>;
  let predicted: readonly SimEvent[] = [];
  let corrected: readonly SimEvent[] = [];
  let start = 0;
  let stage = 0;
  let delivered = 0;

  function advance(turn: boolean): readonly SimEvent[] {
    if (state.tick === 9) {
      state.pickups.push({ id: 1, kind: 'thick', position: { ...state.worms[0].position } });
    }
    const events = stepMatch(state, [turn ? INPUT_LEFT : 0, 0]);
    buffer.save(state);
    return events;
  }

  function restart(): void {
    state = fixture();
    buffer = createRollbackBuffer(state, 16);
    predicted = [];
    corrected = [];
    for (let i = 0; i < 12; i += 1) predicted = [...predicted, ...advance(false)];
    renderer.rollbackTo?.(0);
    start = performance.now();
    stage = 0;
    delivered = 0;
  }
  restart();
  document.querySelector('#restart')!.addEventListener('click', () => {
    void audio.unlock();
    restart();
  });

  function frame(now: number): void {
    let confirmed: readonly SimEvent[] = [];
    if (stage === 0 && now - start >= 1200) {
      buffer.restore(state, 8);
      renderer.rollbackTo?.(8);
      for (let i = 0; i < 5; i += 1) corrected = [...corrected, ...advance(true)];
      stage = 1;
    }
    if (stage === 1 && now - start >= 1900) {
      confirmed = corrected;
      delivered += confirmed.filter((event) => event.type === 'pickup').length;
      stage = 2;
    }
    renderer.render(state, state, 1, confirmed);
    audio.play(confirmed, state);
    status.textContent = `tick ${state.tick} · ${stage === 0 ? 'predicted' : 'corrected'} · `
      + `discarded predicted pickups ${predicted.filter((event) => event.type === 'pickup').length} · `
      + `confirmed pickups delivered ${delivered}`;
    document.body.dataset.ready = 'true';
    document.body.dataset.stage = String(stage);
    document.body.dataset.delivered = String(delivered);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.addEventListener('pagehide', () => {
    renderer.dispose();
    audio.dispose();
  }, { once: true });
} catch (error) {
  status.textContent = `Renderer failed: ${error}`;
  document.body.dataset.ready = 'error';
  console.error(error);
}
