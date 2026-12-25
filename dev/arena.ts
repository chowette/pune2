import { createFixture } from './fixtures';
import { createRenderer } from '../src/render';
import { FlatWrap } from '../src/sim/surfaces/flat-wrap';
import type { MatchConfig, Vec3 } from '../src/sim/types';
import type { RenderLook } from '../src/render/types';

const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
const status = document.querySelector<HTMLElement>('#status')!;
const params = new URLSearchParams(location.search);
if (params.has('no-webgpu')) Object.defineProperty(navigator, 'gpu', { value: undefined });

try {
  const renderer = await createRenderer(canvas);
  const fixture = createFixture();
  const { arenaWidth: width, arenaHeight: height } = fixture.config;
  const surface = new FlatWrap(width, height);
  let look: RenderLook = params.get('look') === 'oldschool' ? 'oldschool' : 'neon';
  let mode: MatchConfig['arenaMode'] = 'wrap-around';
  let round = 1;
  renderer.setLook(look);

  document.querySelector('#look')!.addEventListener('click', () => {
    look = look === 'neon' ? 'oldschool' : 'neon';
    renderer.setLook(look);
  });
  document.querySelector('#mode')!.addEventListener('click', () => {
    mode = mode === 'walls' ? 'wrap-around' : 'walls';
  });
  document.querySelector('#round')!.addEventListener('click', () => { round += 1; });

  const point = (x: number, y: number): Vec3 => ({ x, y, z: 0 });
  function frame(now: number): void {
    const distance = (now / 20) % 220;
    const start = point(width - 110, height * 0.3);
    const step = surface.step(start, point(1, 0), distance);
    const tick = Math.floor(now / 16);
    const obstacles = round % 2
      ? [{ from: point(width * 0.35, height * 0.55), to: point(width * 0.65, height * 0.7), width: 12 }]
      : [{ from: point(width * 0.3, height * 0.7), to: point(width * 0.6, height * 0.5), width: 18 }];
    const state = {
      ...fixture,
      config: { ...fixture.config, arenaMode: mode, obstacles: true },
      round, tick, obstacles,
      worms: [{ ...fixture.worms[0], position: step.point }],
      trails: step.pieces.map((piece) => ({
        ...piece, owner: 0, stroke: 0, width: fixture.worms[0].width, tick,
      })),
      // The fixture replaces its animated history every frame rather than appending.
      clearedBeforeTick: tick,
    };
    renderer.render(state, state, 1, []);
    status.textContent = `${mode} · ${look} · round ${round}`;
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
