import { DynamicDrawUsage, Group, Mesh, Scene, type BufferAttribute } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { Heads } from '../../src/render/heads';
import { Trails } from '../../src/render/trails';
import { TICK_RATE, TRAIL_WIDTH } from '../../src/sim/constants';

function meshes(scene: Scene): Mesh[] {
  return scene.children.filter((child) => child instanceof Mesh);
}

function positions(mesh: Mesh): BufferAttribute {
  return mesh.geometry.getAttribute('position') as BufferAttribute;
}

function quadEnd(mesh: Mesh, quad: number): { x: number; y: number } {
  const p = positions(mesh);
  const a = quad * 6 + 2;
  const b = quad * 6 + 5;
  return { x: (p.getX(a) + p.getX(b)) / 2, y: (p.getY(a) + p.getY(b)) / 2 };
}

function covers(mesh: Mesh, x: number, y: number): boolean {
  const p = positions(mesh);
  for (let i = 0; i < mesh.geometry.drawRange.count; i += 3) {
    const ax = p.getX(i); const ay = p.getY(i);
    const bx = p.getX(i + 1); const by = p.getY(i + 1);
    const cx = p.getX(i + 2); const cy = p.getY(i + 2);
    const side = (px: number, py: number, qx: number, qy: number) => (qx - px) * (y - py) - (qy - py) * (x - px);
    const a = side(ax, ay, bx, by); const b = side(bx, by, cx, cy); const c = side(cx, cy, ax, ay);
    if (a >= -1e-6 && b >= -1e-6 && c >= -1e-6 && a + b + c > 1e-6) return true;
  }
  return false;
}

describe('Trails', () => {
  it.each([TRAIL_WIDTH * 6, TRAIL_WIDTH * 3])('fills a 90 degree wedge with joining width %s', (width) => {
    const state = createFixture();
    state.trails = [
      { owner: 0, stroke: 0, tick: state.tick - 1, width: TRAIL_WIDTH * 6,
        from: { x: 10, y: 50, z: 0 }, to: { x: 100, y: 50, z: 0 } },
      { owner: 0, stroke: 0, tick: state.tick, width,
        from: { x: 100, y: 50, z: 0 }, to: { x: 100, y: 90, z: 0 } },
    ];
    state.worms[0].position = state.trails[1].to;
    const scene = new Scene();
    const trails = new Trails(scene);
    trails.update(state);
    const ribbon = meshes(scene)[0];
    expect(meshes(scene)).toHaveLength(1);
    expect(ribbon.geometry.drawRange.count).toBe(18);
    expect(covers(ribbon, 100 + width / 8, 50 - TRAIL_WIDTH * 6 / 8)).toBe(true);
    trails.update({ ...state, tick: state.tick + 1 });
    expect(covers(ribbon, 100 + width / 8, 50 - TRAIL_WIDTH * 6 / 8)).toBe(true);
    state.clearedBeforeTick = state.tick + 1;
    trails.update(state);
    const fading = scene.getObjectByName('cleared-trails') as Group;
    const faded = fading.children[0] as Mesh;
    expect(covers(faded, 100 + width / 8, 50 - TRAIL_WIDTH * 6 / 8)).toBe(true);
    trails.dispose();
  });

  it('rounds only the stroke ends, by the half width that collision adds', () => {
    const state = createFixture();
    state.trails = [
      { owner: 0, stroke: 0, tick: 1, width: 4, from: { x: 10, y: 50, z: 0 }, to: { x: 20, y: 50, z: 0 } },
      { owner: 0, stroke: 0, tick: 2, width: 4, from: { x: 20, y: 50, z: 0 }, to: { x: 30, y: 50, z: 0 } },
      { owner: 0, stroke: 1, tick: 3, width: 4, from: { x: 50, y: 50, z: 0 }, to: { x: 60, y: 50, z: 0 } },
    ];
    const scene = new Scene();
    const trails = new Trails(scene);
    trails.update(state);
    const caps = meshes(scene)[0].children[0] as Mesh;
    const xs = Array.from({ length: caps.geometry.drawRange.count }, (_, i) => positions(caps).getX(i));
    // Start and end of both strokes, nothing at the joint at x = 20.
    expect(xs).toHaveLength(4 * 18);
    expect(Math.min(...xs)).toBeCloseTo(8);
    expect(Math.max(...xs)).toBeCloseTo(62);
    expect(xs.filter((x) => x > 30 && x < 50).sort((a, b) => a - b).at(0)).toBeGreaterThan(30);
    expect(covers(caps, 31.9, 50)).toBe(true);
    expect(covers(caps, 32.1, 50)).toBe(false);
    expect(covers(caps, 48.1, 50)).toBe(true);
    expect(covers(caps, 20, 51)).toBe(false);
    trails.dispose();
  });

  it('does not join different strokes or separate endpoints', () => {
    const state = createFixture();
    state.trails = [
      { owner: 0, stroke: 0, tick: 1, width: 24,
        from: { x: 10, y: 50, z: 0 }, to: { x: 100, y: 50, z: 0 } },
      { owner: 0, stroke: 1, tick: 2, width: 24,
        from: { x: 100, y: 50, z: 0 }, to: { x: 100, y: 90, z: 0 } },
      { owner: 0, stroke: 1, tick: 3, width: 24,
        from: { x: 20, y: 90, z: 0 }, to: { x: 40, y: 90, z: 0 } },
    ];
    const scene = new Scene();
    const trails = new Trails(scene);
    trails.update(state);
    expect(meshes(scene)[0].geometry.drawRange.count).toBe(18);
    expect(covers(meshes(scene)[0], 103, 47)).toBe(false);
    trails.dispose();
  });

  it('joins a wrap tip only after its path budget reaches the next piece', () => {
    const state = createFixture();
    Object.assign(state.config, { arenaMode: 'wrap-around' });
    const previous = structuredClone(state);
    previous.tick -= 1;
    previous.worms[0].position = { x: 10, y: 50, z: 0 };
    state.worms[0].position = { x: 20, y: 60, z: 0 };
    state.worms[0].distance = previous.worms[0].distance + 20;
    const base = { owner: 0, stroke: 0, tick: state.tick, width: 24 };
    state.trails = [
      { ...base, from: { x: 10, y: 50, z: 0 }, to: { x: 20, y: 50, z: 0 } },
      { ...base, from: { x: 20, y: 50, z: 0 }, to: { x: 20, y: 60, z: 0 } },
    ];
    const scene = new Scene();
    const trails = new Trails(scene);
    trails.update(state, 0.25, previous);
    const ribbon = meshes(scene)[0];
    expect(ribbon.geometry.drawRange.count).toBe(6);
    trails.update(state, 0.75, previous);
    expect(ribbon.geometry.drawRange.count).toBe(18);
    expect(quadEnd(ribbon, 1).y).toBe(55);
    expect(covers(ribbon, 23, 47)).toBe(true);
    trails.dispose();
  });
  it('clips the current tick to the interpolated heads without rewriting committed quads', () => {
    const state = createFixture();
    const previous = createFixture();
    previous.tick -= 1;
    state.worms[0].alive = false;
    const tips = state.trails.filter((segment) => segment.tick === state.tick);
    for (const tip of tips) previous.worms[tip.owner].position = tip.from;
    const scene = new Scene();
    const headScene = new Scene();
    const trails = new Trails(scene);
    const heads = new Heads(headScene);

    trails.update(state, 0, previous);
    const ribbons = meshes(scene);
    const attributes = ribbons.map(positions);
    const prefix = attributes.map((p) => p.array.slice(0, 18));
    expect(ribbons).toHaveLength(state.worms.length);
    expect(attributes.every((p) => p.usage === DynamicDrawUsage)).toBe(true);

    for (const alpha of [0, 0.5, 1, 0]) {
      trails.update(state, alpha, previous);
      heads.update(previous, state, alpha);
      expect(meshes(scene)).toEqual(ribbons);
      for (const { owner, from, to } of tips) {
        const ribbon = ribbons[owner];
        const head = headScene.children[owner].position;
        expect(head.x).toBe(from.x + (to.x - from.x) * alpha);
        expect(head.y).toBe(from.y + (to.y - from.y) * alpha);
        expect(positions(ribbon)).toBe(attributes[owner]);
        expect(positions(ribbon).array.slice(0, 18)).toEqual(prefix[owner]);
        expect(ribbon.geometry.drawRange).toEqual({ start: 0, count: alpha === 0 ? 6 : 12 });
        if (alpha > 0) expect(quadEnd(ribbon, 1)).toEqual({ x: head.x, y: head.y });
      }
    }
    heads.dispose();
    trails.dispose();
  });

  it('skips pieces ahead of the head, draws whole segments by default, and commits them on the next tick', () => {
    const state = createFixture();
    const previous = createFixture();
    previous.tick -= 1;
    const tip = state.trails[2];
    const split = { ...tip.from, x: 360 };
    state.trails.splice(2, 1, { ...tip, to: split }, { ...tip, from: split });
    previous.worms[0].position = { ...tip.from, x: 328 };
    const scene = new Scene();
    const trails = new Trails(scene);

    trails.update(state, 0, previous);
    const ribbon = meshes(scene)[0];
    expect(ribbon.geometry.drawRange.count).toBe(6);
    trails.update(state, 0.5, previous);
    expect(ribbon.geometry.drawRange.count).toBe(12);
    expect(quadEnd(ribbon, 1).x).toBe(350);
    trails.update(state);
    expect(ribbon.geometry.drawRange.count).toBe(18);
    expect(quadEnd(ribbon, 1).x).toBe(split.x);
    expect(quadEnd(ribbon, 2).x).toBe(tip.to.x);
    trails.update(state, 0.5, previous);

    const next = { ...state, tick: state.tick + 1 };
    trails.update(next, 0, state);
    expect(meshes(scene)[0]).toBe(ribbon);
    expect(ribbon.geometry.drawRange.count).toBe(18);
    expect(quadEnd(ribbon, 1).x).toBe(split.x);
    expect(quadEnd(ribbon, 2).x).toBe(tip.to.x);
    trails.dispose();
  });

  it('clips the tip by path distance across a wrap seam and moves the head over the seam', () => {
    const state = createFixture();
    const previous = createFixture();
    previous.tick -= 1;
    const { arenaWidth, arenaHeight } = state.config;
    const wrapConfig = { ...state.config, arenaMode: 'wrap-around' as const };
    Object.assign(state, { config: wrapConfig });
    Object.assign(previous, { config: wrapConfig });
    state.trails = [];
    state.clearedBeforeTick = -1;
    const worm = state.worms[0];
    const y = arenaHeight / 2;
    worm.speed = 6 * TICK_RATE;
    previous.worms[0].position = { x: arenaWidth - 2, y, z: 0 };
    worm.position = { x: 4, y, z: 0 };
    const owner = worm.slot;
    const base = { owner, stroke: 1, tick: state.tick, width: 3 };
    state.trails.push(
      { ...base, from: { x: arenaWidth - 2, y, z: 0 }, to: { x: arenaWidth, y, z: 0 } },
      { ...base, from: { x: 0, y, z: 0 }, to: { x: 4, y, z: 0 } },
    );
    const scene = new Scene();
    const headScene = new Scene();
    const trails = new Trails(scene);
    const heads = new Heads(headScene);

    trails.update(state, 0.25, previous);
    heads.update(previous, state, 0.25);
    let ribbon = meshes(scene)[0];
    expect(ribbon.geometry.drawRange.count).toBe(6);
    expect(quadEnd(ribbon, 0).x).toBeCloseTo(arenaWidth - 0.5);
    expect(headScene.children[0].position.x).toBeCloseTo(arenaWidth - 0.5);

    trails.update(state, 0.75, previous);
    heads.update(previous, state, 0.75);
    ribbon = meshes(scene)[0];
    expect(ribbon.geometry.drawRange.count).toBe(12);
    expect(quadEnd(ribbon, 0).x).toBe(arenaWidth);
    expect(quadEnd(ribbon, 1).x).toBeCloseTo(2.5);
    expect(headScene.children[0].position.x).toBeCloseTo(2.5);
    heads.dispose();
    trails.dispose();
  });

  it.each(['new round', 'tick regression'] as const)('resets committed quads and tip on %s', (reason) => {
    const state = createFixture();
    const scene = new Scene();
    const trails = new Trails(scene);
    trails.update(state);
    const old = meshes(scene)[0];
    expect(old.geometry.drawRange.count).toBe(12);

    const next = createFixture();
    next.trails[0] = { ...next.trails[0], to: { x: 320, y: 250, z: 0 } };
    if (reason === 'new round') {
      next.round += 1;
      const end = { x: 362, y: 250, z: 0 };
      next.trails[2] = { ...next.trails[2], to: end };
      next.worms[0].position = end;
    } else {
      next.tick -= 1;
    }
    trails.update(next, 0, state);

    const ribbon = meshes(scene)[0];
    expect(ribbon).not.toBe(old);
    expect(old.parent).toBeNull();
    expect(quadEnd(ribbon, 0).x).toBe(320);
    expect(ribbon.geometry.drawRange.count).toBe(reason === 'new round' ? 12 : 6);
    if (reason === 'new round') expect(quadEnd(ribbon, 1).x).toBe(362);
    trails.dispose();
  });

  it('drops quads when history is cleared or shortened', () => {
    const state = createFixture();
    const scene = new Scene();
    const trails = new Trails(scene);
    trails.update(state);
    expect(meshes(scene).map((ribbon) => ribbon.geometry.drawRange.count)).toEqual([12, 12]);

    state.clearedBeforeTick = state.tick;
    trails.update(state);
    expect(meshes(scene).map((ribbon) => ribbon.geometry.drawRange.count)).toEqual([6, 6]);
    expect(quadEnd(meshes(scene)[0], 0).x).toBe(state.worms[0].position.x);

    state.trails.pop();
    trails.update(state);
    expect(meshes(scene).map((ribbon) => ribbon.geometry.drawRange.count)).toEqual([6]);
    trails.dispose();
  });
});
