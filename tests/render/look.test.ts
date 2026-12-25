import { Light, Line, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PointLight, Scene } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { createArena } from '../../src/render/arena';
import { Effects } from '../../src/render/effects';
import { Heads } from '../../src/render/heads';
import { createRenderer } from '../../src/render';
import { LookController, lookFeatures, type BloomFactory } from '../../src/render/look';
import { pixelRatio, PERFORMANCE } from '../../src/render/performance';
import { Trails } from '../../src/render/trails';
import type { SimEvent } from '../../src/sim/types';

const rendererMocks = vi.hoisted(() => ({
  bloom: vi.fn(() => ({ render: vi.fn(), dispose: vi.fn() })),
  setPixelRatio: vi.fn(),
  setSize: vi.fn(),
  render: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('three/webgpu', async (importOriginal) => ({
  ...await importOriginal<typeof import('three/webgpu')>(),
  WebGPURenderer: class {
    init = async () => {};
    setPixelRatio = rendererMocks.setPixelRatio;
    setSize = rendererMocks.setSize;
    render = rendererMocks.render;
    dispose = rendererMocks.dispose;
  },
}));
vi.mock('../../src/render/post', () => ({ createBloom: rendererMocks.bloom }));

const fixtureEvents: SimEvent[] = [
  { type: 'death', tick: 144, worm: 0, cause: { kind: 'wall' } },
  { type: 'gap-crossed', tick: 144, worm: 1, gateOwner: 0 },
];

describe('render look', () => {
  it('never creates bloom in oldschool at any glow level, including scene changes', () => {
    const factory = vi.fn<BloomFactory>(() => ({ render: vi.fn(), dispose: vi.fn() }));
    const look = new LookController(factory);
    look.setLook('oldschool');
    look.setScene(new Scene(), new OrthographicCamera());
    for (const glow of ['off', 'low', 'high'] as const) look.setGlow(glow);
    expect(look.render()).toBe(false);
    expect(factory).not.toHaveBeenCalled();
    look.dispose();
  });

  it('disposes the pipeline when switching live, replacing the scene, and disposing', () => {
    const pipelines: { render: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }[] = [];
    const factory = vi.fn<BloomFactory>(() => {
      const pipeline = { render: vi.fn(), dispose: vi.fn() };
      pipelines.push(pipeline);
      return pipeline;
    });
    const look = new LookController(factory);
    const scene = new Scene();
    const camera = new OrthographicCamera();
    look.setScene(scene, camera);
    expect(look.render()).toBe(true);
    expect(pipelines[0].render).toHaveBeenCalledOnce();
    look.setLook('oldschool');
    expect(pipelines[0].dispose).toHaveBeenCalledOnce();
    expect(look.render()).toBe(false);
    look.setLook('neon');
    expect(factory).toHaveBeenCalledTimes(2);
    look.setScene(new Scene(), camera);
    expect(pipelines[1].dispose).toHaveBeenCalledOnce();
    look.setGlow('low');
    expect(pipelines[2].dispose).toHaveBeenCalledOnce();
    expect(factory.mock.calls[3][2]).toBe(0.6);
    look.dispose();
    expect(pipelines[3].dispose).toHaveBeenCalledOnce();
  });

  it('only changes bloom strength with glow, and neon off retains lights and effects', () => {
    const factory = vi.fn<BloomFactory>(() => ({ render: vi.fn(), dispose: vi.fn() }));
    const look = new LookController(factory);
    look.setGlow('off');
    const scene = new Scene();
    look.setScene(scene, new OrthographicCamera());
    expect(factory).not.toHaveBeenCalled();
    expect(look.render()).toBe(false);
    expect(look.features).toEqual({
      grid: true, glow: true, bloom: false, bloomStrength: 0, headLights: true, effects: true,
    });
    const state = createFixture();
    const heads = new Heads(scene, look.features);
    const effects = new Effects(scene, look.features, 'high');
    heads.update(state, state, 1);
    effects.emit(fixtureEvents, state, 0);
    expect(scene.getObjectByName('head-light')).toBeInstanceOf(PointLight);
    expect(scene.getObjectByName('death-burst')?.children).toHaveLength(24);
    expect(scene.getObjectByName('gap-sparks')?.children).toHaveLength(12);
    for (const [glow, strength] of [['low', 0.6], ['high', 1]] as const) {
      look.setGlow(glow);
      expect(factory.mock.lastCall?.[2]).toBe(strength);
    }
    look.setGlow('off');
    expect(factory).toHaveBeenCalledTimes(2);
    expect(look.render()).toBe(false);
    effects.dispose();
    heads.dispose();
    look.dispose();
  });

  it('changes performance without rebuilding bloom and applies the new pixel ratio', async () => {
    rendererMocks.bloom.mockClear();
    rendererMocks.setPixelRatio.mockClear();
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    const renderer = await createRenderer({ clientWidth: 800, clientHeight: 600 } as HTMLCanvasElement);
    const state = createFixture();
    renderer.render(state, state, 1, []);
    expect(rendererMocks.bloom).toHaveBeenCalledTimes(1);
    expect(rendererMocks.setPixelRatio).toHaveBeenLastCalledWith(2);
    renderer.setPerformance('low');
    renderer.render(state, state, 1, []);
    expect(rendererMocks.bloom).toHaveBeenCalledTimes(1);
    expect(rendererMocks.setPixelRatio).toHaveBeenLastCalledWith(1);
    renderer.setPerformance('medium');
    renderer.render(state, state, 1, []);
    expect(rendererMocks.bloom).toHaveBeenCalledTimes(1);
    expect(rendererMocks.setPixelRatio).toHaveBeenLastCalledWith(1.5);
    renderer.dispose();
    vi.unstubAllGlobals();
  });

  it('builds only a plain wall and flat trail meshes in oldschool', () => {
    const state = createFixture();
    const features = lookFeatures('oldschool', 'high');
    const arena = createArena(state.config.arenaWidth, state.config.arenaHeight, features);
    const trails = new Trails(arena.scene, features);
    trails.update(state);
    expect(arena.scene.children.filter((child) => child instanceof Line)).toHaveLength(1);
    const meshes = arena.scene.children.filter((child): child is Mesh => child instanceof Mesh
      && child.name !== 'backdrop' && child.name !== 'arena-fill');
    expect(meshes).toHaveLength(2);
    expect(meshes.every((mesh) => mesh.material instanceof MeshBasicMaterial)).toBe(true);
    expect(arena.scene.children.some((child) => child instanceof Light || /glow|grid|floor/i.test(child.name))).toBe(false);
    trails.dispose();
    arena.dispose();
  });

  it('builds an emissive ribbon and grid in neon', () => {
    const state = createFixture();
    const features = lookFeatures('neon', 'high');
    const arena = createArena(state.config.arenaWidth, state.config.arenaHeight, features);
    const trails = new Trails(arena.scene, features);
    trails.update(state);
    expect(arena.scene.getObjectByName('grid')).toBeDefined();
    expect(arena.scene.getObjectByName('wall-glow')).toBeDefined();
    const ribbons = arena.scene.children.filter((child): child is Mesh => child instanceof Mesh && child.material instanceof MeshStandardMaterial);
    expect(ribbons).toHaveLength(2);
    expect((ribbons[0].material as MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(0);
    expect(ribbons[0].geometry.getAttribute('normal').getZ(0)).toBe(1);
    trails.dispose();
    arena.dispose();
  });

  it('oldschool heads have no lights and fixture events add no effect objects or flashes', () => {
    const state = createFixture();
    const scene = new Scene();
    const features = lookFeatures('oldschool', 'high');
    const heads = new Heads(scene, features);
    const flash = vi.fn();
    const effects = new Effects(scene, features, 'high', flash);
    heads.update(state, state, 1);
    const before = scene.children.length;
    effects.emit(fixtureEvents, state, 0);
    effects.update(100);
    let lights = 0;
    scene.traverse((object) => { if (object instanceof Light) lights += 1; });
    expect(lights).toBe(0);
    expect(scene.children).toHaveLength(before);
    expect(scene.getObjectByName('death-burst')).toBeUndefined();
    expect(scene.getObjectByName('gap-sparks')).toBeUndefined();
    expect(flash).not.toHaveBeenCalled();
    effects.dispose();
    heads.dispose();
  });

  it('neon heads carry colored lights that follow interpolation and are removed with their heads', () => {
    const state = createFixture();
    const previous = createFixture();
    previous.worms[0].position = { x: 300, y: 200, z: 0 };
    const scene = new Scene();
    const heads = new Heads(scene, lookFeatures('neon', 'high'));
    heads.update(previous, state, 0.5);
    const light = scene.getObjectByName('head-light') as PointLight;
    expect(light).toBeInstanceOf(PointLight);
    expect(light.color.getHexString()).toBe(state.config.slots[0].color.slice(1).toLowerCase());
    expect(light.parent?.position.x).toBe(336);
    state.worms.shift();
    heads.update(previous, state, 1);
    expect(light.parent?.parent).toBeNull();
    heads.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('spawns and expires fixture bursts, flashes trails, and handles performance changes', () => {
    const state = createFixture();
    const scene = new Scene();
    const features = lookFeatures('neon', 'high');
    const trails = new Trails(scene, features);
    trails.update(state);
    const effects = new Effects(scene, features, 'high', (slot, now) => trails.flash(slot, now), () => 0.5);
    effects.emit(fixtureEvents, state, 1000);
    const death = scene.getObjectByName('death-burst')!;
    const gap = scene.getObjectByName('gap-sparks')!;
    expect(death.children).toHaveLength(PERFORMANCE.high.deathParticles);
    expect(gap.children).toHaveLength(PERFORMANCE.high.gapParticles);
    expect(death.position.x).toBe(state.worms[0].position.x);
    const trail = scene.children.find((child): child is Mesh => child instanceof Mesh)!;
    trails.updateFlashes(1000);
    expect((trail.material as MeshStandardMaterial).emissiveIntensity).toBe(7);
    effects.update(1200);
    expect(death.children[0].position.length()).toBeGreaterThan(0);
    trails.updateFlashes(1400);
    expect((trail.material as MeshStandardMaterial).emissiveIntensity).toBe(2);
    effects.update(1650);
    expect(scene.getObjectByName('death-burst')).toBeUndefined();
    expect(scene.getObjectByName('gap-sparks')).toBeUndefined();

    effects.setPerformance('low');
    effects.emit(fixtureEvents, state, 2000);
    expect(scene.getObjectByName('death-burst')?.children).toHaveLength(PERFORMANCE.low.deathParticles);
    expect(scene.getObjectByName('gap-sparks')?.children).toHaveLength(PERFORMANCE.low.gapParticles);
    effects.setPerformance('medium');
    expect(scene.getObjectByName('death-burst')).toBeUndefined();
    effects.emit(fixtureEvents, state, 2050);
    expect(scene.getObjectByName('death-burst')?.children).toHaveLength(PERFORMANCE.medium.deathParticles);
    expect(scene.getObjectByName('gap-sparks')?.children).toHaveLength(PERFORMANCE.medium.gapParticles);
    effects.clear();
    effects.emit([{ type: 'death', tick: 1, worm: 99, cause: { kind: 'wall' } }, { type: 'round-end', tick: 1, survivor: null }], state, 2100);
    expect(scene.getObjectByName('death-burst')).toBeUndefined();
    effects.dispose();
    trails.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('uses the specified particle and resolution budgets at each performance level', () => {
    expect(PERFORMANCE).toEqual({
      low: { resolution: 0.5, deathParticles: 6, gapParticles: 3 },
      medium: { resolution: 0.75, deathParticles: 14, gapParticles: 7 },
      high: { resolution: 1, deathParticles: 24, gapParticles: 12 },
    });
    expect(pixelRatio('low', 2)).toBe(1);
    expect(pixelRatio('medium', 2)).toBe(1.5);
    expect(pixelRatio('high', 2)).toBe(2);
    expect(pixelRatio('high', 5)).toBe(2);
  });
});
