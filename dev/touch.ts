import { createFixture } from './hud';
import { TouchInput } from '../src/input/touch';
import { createRenderer } from '../src/render';
import { createTouchScreen } from '../src/ui/touch/screen';

const host = document.querySelector<HTMLElement>('.touch-preview')!;
const stage = document.querySelector<HTMLElement>('#stage')!;
const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
const size = document.querySelector<HTMLSelectElement>('#size')!;
const seats = document.querySelector<HTMLSelectElement>('#seats')!;
const phase = document.querySelector<HTMLSelectElement>('#phase')!;
const status = document.querySelector<HTMLElement>('#status')!;
const fixture = createFixture();

try {
  const renderer = await createRenderer(canvas);
  let screen: ReturnType<typeof createTouchScreen> | undefined;
  let input: TouchInput | undefined;
  function rebuild(): void {
    input?.dispose();
    screen?.dispose();
    const [width, height] = size.value.split('x').map(Number);
    host.style.width = `${width}px`;
    host.style.height = `${height}px`;
    const count = Math.min(Number(seats.value), width === 1180 ? 4 : 2);
    const slots = Array.from({ length: count }, (_, index) => index);
    screen = createTouchScreen(host, stage, {
      mode: width === 1180 ? 'tablet' : 'phone',
      slots,
      viewport: () => ({ width, height }),
      held: (seat) => input?.held(seat) ?? 0,
      onPause: () => { status.textContent = 'Long press'; },
    });
    input = new TouchInput(screen.controls, screen.layout, slots);
  }
  for (const select of [size, seats, phase]) select.addEventListener('change', rebuild);
  rebuild();
  function draw(): void {
    const state = { ...fixture, phase: phase.value as typeof fixture.phase };
    screen?.update(state);
    renderer.render(state, state, 1, []);
    document.body.dataset.ready = 'true';
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  window.addEventListener('pagehide', () => { input?.dispose(); screen?.dispose(); renderer.dispose(); }, { once: true });
} catch (error) {
  status.textContent = `Renderer failed: ${error}`;
  document.body.dataset.ready = 'error';
}
