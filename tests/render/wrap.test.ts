import { Line, Mesh, Scene, type DataTexture, type MeshBasicMaterial } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { createArena } from '../../src/render/arena';
import { lookFeatures } from '../../src/render/look';
import { Trails } from '../../src/render/trails';
import { headCopies, interpolateWrapped } from '../../src/render/wrap';
import { FlatWrap } from '../../src/sim/surfaces/flat-wrap';

const renderCalls = vi.hoisted(() => ({ scenes: [] as unknown[] }));
vi.mock('three/webgpu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three/webgpu')>();
  return {
    ...actual,
    WebGPURenderer: class {
      async init() {}
      setPixelRatio() {}
      setSize() {}
      render(scene: unknown) { renderCalls.scenes.push(scene); }
      dispose() {}
    },
  };
});
vi.mock('../../src/render/post', () => ({
  createBloom: (_renderer: unknown, scene: unknown) => ({
    render: () => renderCalls.scenes.push(scene), dispose: () => {},
  }),
}));

const point = (x: number, y: number) => ({ x, y, z: 0 });

describe.each(['neon', 'oldschool'] as const)('wrap rendering in %s', (look) => {
  afterEach(() => {
    renderCalls.scenes.length = 0;
    vi.unstubAllGlobals();
  });

  it('draws walls only in walls mode, with no wrap edge glow', () => {
    const features = lookFeatures(look, 'high');
    const walls = createArena(100, 80, features, 'walls');
    const wrap = createArena(100, 80, features, 'wrap-around');
    expect(walls.scene.getObjectByName('wall')).toBeInstanceOf(Line);
    expect(wrap.scene.getObjectByName('wall')).toBeUndefined();
    expect(wrap.scene.getObjectByName('wall-glow')).toBeUndefined();
    expect(walls.scene.getObjectByName('wall-glow') !== undefined).toBe(features.glow);
    walls.dispose();
    wrap.dispose();
  });

  it('surrounds the arena with a dark backdrop that fills the view and changes color per repaint', () => {
    const arena = createArena(100, 80, lookFeatures(look, 'high'), 'wrap-around');
    arena.resize(400, 100);
    const backdrop = arena.scene.getObjectByName('backdrop') as Mesh;
    expect(backdrop.scale.x).toBe(arena.camera.right - arena.camera.left);
    expect(backdrop.scale.y).toBe(arena.camera.top - arena.camera.bottom);
    expect(backdrop.position.z).toBeLessThan(arena.scene.getObjectByName('arena-fill')!.position.z);
    const texture = (backdrop.material as MeshBasicMaterial).map as DataTexture;
    const pixels = () => (texture.image.data as Uint8Array).filter((_, index) => index % 4 !== 3);
    const before = pixels();
    expect(before.reduce((max, value) => Math.max(max, value))).toBeLessThan(96);
    arena.recolor();
    expect(pixels()).not.toEqual(before);
    arena.dispose();
  });

  it('renders split step pieces separately, without a ribbon through the arena', () => {
    const scene = new Scene();
    const trails = new Trails(scene, lookFeatures(look, 'high'));
    const fixture = createFixture();
    const pieces = new FlatWrap(100, 80).step(point(98, 40), point(1, 0), 4).pieces;
    fixture.trails = pieces.map((piece) => ({ ...piece, owner: 0, stroke: 0, width: 2, tick: 144 }));
    trails.update(fixture);
    const ribbon = scene.children[0] as Mesh;
    const positions = ribbon.geometry.getAttribute('position');
    expect(ribbon.geometry.drawRange.count).toBe(12);
    for (let i = 0; i < 12; i += 3) {
      const xs = [positions.getX(i), positions.getX(i + 1), positions.getX(i + 2)];
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(2);
      expect(xs.every((x) => x <= 2 || x >= 98)).toBe(true);
    }
    trails.dispose();
  });

  it('rebuilds the renderer scene on arena mode changes', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    const { createRenderer } = await import('../../src/render');
    const renderer = await createRenderer({ clientWidth: 800, clientHeight: 600 } as HTMLCanvasElement);
    renderer.setLook(look);
    const state = createFixture();
    renderer.render(state, state, 1, []);
    const wallScene = renderCalls.scenes.at(-1) as Scene;
    expect(wallScene.getObjectByName('wall')).toBeDefined();
    const wrap = { ...state, config: { ...state.config, arenaMode: 'wrap-around' as const } };
    renderer.render(wrap, wrap, 1, []);
    const wrapScene = renderCalls.scenes.at(-1) as Scene;
    expect(wrapScene).not.toBe(wallScene);
    expect(wrapScene.getObjectByName('wall')).toBeUndefined();
    renderer.render(state, state, 1, []);
    expect((renderCalls.scenes.at(-1) as Scene).getObjectByName('wall')).toBeDefined();
    renderer.dispose();
  });
});

it('uses shortest offsets in both axes and generates corner copies', () => {
  expect(interpolateWrapped(point(99, 79), point(1, 1), 0.5, 100, 80)).toEqual(point(0, 0));
  expect(headCopies(point(1, 1), 2, 100, 80)).toEqual([point(0, 80), point(100, 0), point(100, 80)]);
});
