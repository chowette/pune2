import { WebGPURenderer } from 'three/webgpu';
import type { MatchConfig, ReadonlySimState, SimEvent } from '../sim/types';
import type { Renderer, RenderLook, RenderPerformance } from './types';
import { createArena } from './arena';
import { Arrows } from './arrows';
import { Bonuses } from './bonuses';
import { Effects } from './effects';
import { EffectBadges } from './effects/effect-badges';
import { DeathFade } from './fade';
import { Heads, interpolatedHead } from './heads';
import { LookController } from './look';
import { Obstacles } from './obstacles';
import { createBloom } from './post';
import { pixelRatio } from './performance';
import { Trails } from './trails';

/** Initialize Three's WebGPU renderer, including its automatic WebGL2 fallback. */
export async function createRenderer(canvas: HTMLCanvasElement): Promise<Renderer> {
  const renderer = new WebGPURenderer({ canvas, antialias: true });
  await renderer.init();
  const look = new LookController((scene, camera, strength) => createBloom(renderer, scene, camera, strength));
  // Death timestamps belong to the round, not to a particular scene or look.
  const fade = new DeathFade();
  let arena: ReturnType<typeof createArena> | undefined;
  let trails: Trails | undefined;
  let heads: Heads | undefined;
  let obstacles: Obstacles | undefined;
  let arrows: Arrows | undefined;
  let bonuses: Bonuses | undefined;
  let effects: Effects | undefined;
  let badges: EffectBadges | undefined;
  let arenaWidth = 0;
  let arenaHeight = 0;
  let arenaMode: MatchConfig['arenaMode'] | undefined;
  let viewWidth = 0;
  let viewHeight = 0;
  let currentLook: RenderLook = 'neon';
  let performanceLevel: RenderPerformance = 'high';
  let viewRatio = 0;
  let round = -1;

  function releaseScene(): void {
    look.setScene();
    effects?.dispose();
    badges?.dispose();
    trails?.dispose();
    heads?.dispose();
    obstacles?.dispose();
    arrows?.dispose();
    bonuses?.dispose();
    arena?.dispose();
    trails = undefined;
    heads = undefined;
    obstacles = undefined;
    arrows = undefined;
    bonuses = undefined;
    effects = undefined;
    badges = undefined;
    arena = undefined;
    round = -1;
  }

  function render(previous: ReadonlySimState, current: ReadonlySimState, alpha: number, events: readonly SimEvent[]): void {
    const { arenaWidth: width, arenaHeight: height, arenaMode: mode } = current.config;
    if (!arena || width !== arenaWidth || height !== arenaHeight || mode !== arenaMode) {
      releaseScene();
      arena = createArena(width, height, look.features, mode);
      trails = new Trails(arena.scene, look.features, fade);
      heads = new Heads(arena.scene, look.features, fade);
      obstacles = new Obstacles(arena.scene, look.features);
      arrows = new Arrows(arena.scene, look.features);
      bonuses = new Bonuses(arena.scene, look.features);
      badges = new EffectBadges(arena.scene, look.features);
      effects = new Effects(arena.scene, look.features, performanceLevel, (owner, now) => trails?.flash(owner, now));
      look.setScene(arena.scene, arena.camera);
      arenaWidth = width;
      arenaHeight = height;
      arenaMode = mode;
      viewWidth = 0;
    }
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    const ratio = pixelRatio(performanceLevel, window.devicePixelRatio);
    if (w !== viewWidth || h !== viewHeight || ratio !== viewRatio) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
      arena.resize(w, h);
      viewWidth = w;
      viewHeight = h;
      viewRatio = ratio;
    }
    if (round !== current.round) {
      effects?.clear();
      // A fresh scene already has its own color.
      if (round !== -1) arena.recolor();
    }
    round = current.round;
    trails?.update(current, alpha, previous);
    obstacles?.update(current);
    bonuses?.update(current);
    badges?.update(current);
    heads?.update(previous, current, alpha);
    arrows?.update(previous, current, alpha);
    const now = performance.now();
    effects?.emit(events, current, now);
    effects?.update(now, {
      head(slot) {
        const worm = current.worms.find((candidate) => candidate.slot === slot);
        return worm && interpolatedHead(previous, current, worm, alpha);
      },
      wrap: mode === 'wrap-around' ? { width, height } : undefined,
    });
    trails?.updateFlashes(now);
    if (!look.render()) renderer.render(arena.scene, arena.camera);
  }

  return {
    render,
    rollbackTo(tick) {
      trails?.rollbackTo(tick);
    },
    setGlow(nextGlow) {
      look.setGlow(nextGlow);
    },
    setPerformance(nextPerformance) {
      performanceLevel = nextPerformance;
      effects?.setPerformance(nextPerformance);
    },
    setLook(nextLook) {
      if (nextLook === currentLook) return;
      releaseScene();
      currentLook = nextLook;
      look.setLook(nextLook);
    },
    dispose() {
      releaseScene();
      fade.reset();
      look.dispose();
      renderer.dispose();
    },
  };
}
