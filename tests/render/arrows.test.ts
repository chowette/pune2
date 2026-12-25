import { Color, Group, Light, Mesh, MeshBasicMaterial, PlaneGeometry, Scene } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { Arrows } from '../../src/render/arrows';
import { createRenderer } from '../../src/render';
import { lookFeatures } from '../../src/render/look';
import { createMatch, stepMatch } from '../../src/sim/match';
import { INPUT_LEFT } from '../../src/sim/types';

const rendererMocks = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock('three/webgpu', async (importOriginal) => ({
  ...await importOriginal<typeof import('three/webgpu')>(),
  WebGPURenderer: class {
    init = async () => {};
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    render = rendererMocks.render;
    dispose = vi.fn();
  },
}));
vi.mock('../../src/render/post', () => ({
  createBloom: () => ({ render: vi.fn(), dispose: vi.fn() }),
}));

function arrowParts(group: Group) {
  const shaft = group.getObjectByName('arrow-shaft') as Mesh<PlaneGeometry, MeshBasicMaterial>;
  const tip = group.getObjectByName('arrow-tip') as Mesh;
  return { shaft, tip, material: shaft.material as MeshBasicMaterial };
}

describe('heading arrows', () => {
  it('creates a shaft and tip at each fresh head for every start mode, then hides them', () => {
    for (const startMode of ['toward-center', 'random', 'aim', 'aim-random'] as const) {
      const state = createMatch({ ...createFixture().config, startMode }, 42);
      const scene = new Scene();
      const arrows = new Arrows(scene, lookFeatures('oldschool', 'high'));
      arrows.update(state, state, 1);
      expect(scene.children).toHaveLength(state.worms.length);
      for (const [index, worm] of state.worms.entries()) {
        const group = scene.children[index] as Group;
        const { shaft, tip, material } = arrowParts(group);
        expect(group.name).toBe('heading-arrow');
        expect(group.visible).toBe(true);
        expect(group.position.x).toBe(worm.position.x);
        expect(group.position.y).toBe(worm.position.y);
        expect(group.rotation.z).toBeCloseTo(Math.atan2(worm.heading.y, worm.heading.x));
        expect(group.children).toHaveLength(2);
        expect(shaft.position.x - shaft.geometry.parameters.width / 2).toBe(worm.headRadius);
        expect(tip.position.x).toBeGreaterThan(shaft.position.x);
        expect(material.color.equals(new Color(state.config.slots[worm.slot].color))).toBe(true);
        expect(tip.material).toBe(material);
      }
      for (const phase of ['running', 'round-end', 'match-end'] as const) {
        state.phase = phase;
        arrows.update(state, state, 1);
        expect(scene.children.every((group) => !group.visible)).toBe(true);
      }
      arrows.dispose();
      expect(scene.children).toHaveLength(0);
    }
  });

  it('boosts neon colors without lights, including when bloom is off', () => {
    const state = createMatch(createFixture().config, 42);
    for (const look of [lookFeatures('neon', 'off'), lookFeatures('neon', 'high'), lookFeatures('oldschool', 'high')]) {
      const scene = new Scene();
      const arrows = new Arrows(scene, look);
      arrows.update(state, state, 1);
      const material = arrowParts(scene.children[0] as Group).material;
      const color = new Color(state.config.slots[state.worms[0].slot].color).multiplyScalar(look.glow ? 2 : 1);
      expect(material.color.equals(color)).toBe(true);
      expect(material.toneMapped).toBe(false);
      let lights = 0;
      scene.traverse((object) => { if (object instanceof Light) lights += 1; });
      expect(lights).toBe(0);
      arrows.dispose();
    }
  });

  it('interpolates position and heading on the shortest arc only within a round', () => {
    const state = createMatch({ ...createFixture().config, startMode: 'aim' }, 42);
    const previous = structuredClone(state);
    const worm = state.worms[0];
    previous.worms[0].position = { x: 10, y: 20, z: 0 };
    worm.position = { x: 30, y: 60, z: 0 };
    previous.worms[0].heading = { x: Math.cos(3), y: Math.sin(3), z: 0 };
    worm.heading = { x: Math.cos(-3), y: Math.sin(-3), z: 0 };
    const scene = new Scene();
    const arrows = new Arrows(scene);
    arrows.update(previous, state, 0.5);
    expect(scene.children[0].position.x).toBe(20);
    expect(scene.children[0].position.y).toBe(40);
    expect(scene.children[0].rotation.z).toBeCloseTo(Math.PI);
    arrows.update(previous, state, -1);
    expect(scene.children[0].rotation.z).toBeCloseTo(3);
    arrows.update(previous, state, 2);
    expect(Math.sin(scene.children[0].rotation.z)).toBeCloseTo(Math.sin(-3));
    state.round += 1;
    arrows.update(previous, state, 0);
    expect(scene.children[0].position.x).toBe(30);
    expect(scene.children[0].rotation.z).toBeCloseTo(-3);
    arrows.dispose();
  });

  it('tracks actual aim steering and disposes removed slots and the remaining resources', () => {
    const state = createMatch({ ...createFixture().config, startMode: 'aim' }, 42);
    const previous = structuredClone(state);
    stepMatch(state, [INPUT_LEFT, 0]);
    const scene = new Scene();
    const arrows = new Arrows(scene);
    arrows.update(previous, state, 0.5);
    const group = scene.children[0] as Group;
    const oldAngle = Math.atan2(previous.worms[0].heading.y, previous.worms[0].heading.x);
    expect(group.rotation.z - oldAngle).toBeCloseTo(state.worms[0].turnRate / 120);
    const { shaft, tip, material } = arrowParts(group);
    const shaftDispose = vi.spyOn(shaft.geometry, 'dispose');
    const tipDispose = vi.spyOn(tip.geometry, 'dispose');
    const materialDispose = vi.spyOn(material, 'dispose');
    state.worms.shift();
    arrows.update(previous, state, 1);
    expect(scene.children).toHaveLength(1);
    expect(group.parent).toBeNull();
    expect(shaftDispose).toHaveBeenCalledOnce();
    expect(tipDispose).toHaveBeenCalledOnce();
    expect(materialDispose).toHaveBeenCalledOnce();
    arrows.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('wires arrows into rendered scenes and rebuilds them on look and arena changes', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    rendererMocks.render.mockClear();
    const renderer = await createRenderer({ clientWidth: 800, clientHeight: 600 } as HTMLCanvasElement);
    renderer.setGlow('off');
    const state = createMatch(createFixture().config, 42);
    renderer.render(state, state, 1, []);
    const neon = rendererMocks.render.mock.lastCall![0] as Scene;
    expect(neon.children.filter((child) => child.name === 'heading-arrow')).toHaveLength(state.worms.length);
    renderer.setLook('oldschool');
    renderer.render(state, state, 1, []);
    const flat = rendererMocks.render.mock.lastCall![0] as Scene;
    expect(flat).not.toBe(neon);
    const arrow = flat.children.find((child) => child.name === 'heading-arrow') as Group;
    expect(arrowParts(arrow).material.color.equals(new Color(state.config.slots[0].color))).toBe(true);
    expect(neon.children).toHaveLength(0);
    state.phase = 'running';
    renderer.render(state, state, 1, []);
    expect(arrow.visible).toBe(false);
    const resized = { ...state, config: { ...state.config, arenaWidth: state.config.arenaWidth + 1 } };
    renderer.render(state, resized, 1, []);
    const nextScene = rendererMocks.render.mock.lastCall![0] as Scene;
    expect(nextScene).not.toBe(flat);
    expect(flat.children).toHaveLength(0);
    renderer.dispose();
    expect(nextScene.children).toHaveLength(0);
    vi.unstubAllGlobals();
  });
});
