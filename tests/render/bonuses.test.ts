import { Group, Mesh, MeshBasicMaterial, Scene, type BufferGeometry, type Material } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { Bonuses } from '../../src/render/bonuses';
import { Effects } from '../../src/render/effects';
import { EffectBadges } from '../../src/render/effects/effect-badges';
import { lookFeatures } from '../../src/render/look';
import { Trails } from '../../src/render/trails';
import type { BonusKind, SimEvent } from '../../src/sim/types';
import { BONUS_DURATION_TICKS } from '../../src/sim/bonuses/constants';
import { BONUS_KINDS } from '../../src/sim/bonuses/types';

const point = (x: number, y = 0) => ({ x, y, z: 0 });

function meshOf(parent: Scene | Group) {
  return parent.children.find((child) => child instanceof Mesh) as Mesh<BufferGeometry, Material>;
}

describe('bonus rendering', () => {
  it('draws ten distinct effect pictograms with identical geometry in both looks and handles rollback', () => {
    const geometries: number[][][] = [];
    for (const look of ['neon', 'oldschool'] as const) {
      const state = createFixture();
      state.worms[0].effects = BONUS_KINDS.map((kind) => ({ kind, ticksLeft: BONUS_DURATION_TICKS / 2 }));
      state.worms[0].effects.push({ kind: 'thick', ticksLeft: BONUS_DURATION_TICKS });
      const scene = new Scene();
      const badges = new EffectBadges(scene, lookFeatures(look, 'high'));
      badges.update(state);
      geometries.push(BONUS_KINDS.map((kind) => {
        const icon = scene.getObjectByName(`effect-icon-0-${kind}`) as Mesh;
        const bar = scene.getObjectByName(`effect-bar-0-${kind}`) as Mesh;
        expect(icon).toBeDefined();
        expect(bar.position.x).toBeGreaterThan(icon.position.x);
        const color = (icon.material as MeshBasicMaterial).color;
        expect(Math.max(color.r, color.g, color.b) > 1).toBe(look === 'neon');
        return Array.from(icon.geometry.getAttribute('position').array);
      }));
      expect((scene.getObjectByName('effect-bar-0-thick') as Mesh).scale.x).toBe(1);
      state.worms[0].effects = [];
      badges.update(state);
      expect(scene.children).toHaveLength(0);
      state.tick -= 1;
      state.worms[0].effects = [{ kind: 'drunk', ticksLeft: BONUS_DURATION_TICKS / 4 }];
      badges.update(state);
      expect(scene.getObjectByName('effect-icon-0-drunk')).toBeDefined();
      expect((scene.getObjectByName('effect-bar-0-drunk') as Mesh).scale.x).toBe(0.25);
      badges.dispose();
    }
    expect(new Set(geometries[0].map((geometry) => JSON.stringify(geometry))).size).toBe(BONUS_KINDS.length);
    expect(geometries[1]).toEqual(geometries[0]);
  });

  it.each(['neon', 'oldschool'] as const)('shows Drunk badge without a separate marker in %s', (look) => {
    const scene = new Scene();
    const state = createFixture();
    state.worms[0].effects = [
      { kind: 'thick', ticksLeft: BONUS_DURATION_TICKS / 4 },
      { kind: 'thick', ticksLeft: BONUS_DURATION_TICKS / 2 },
      { kind: 'drunk', ticksLeft: BONUS_DURATION_TICKS },
    ];
    const badges = new EffectBadges(scene, lookFeatures(look, 'high'));
    badges.update(state);
    const icon = scene.getObjectByName('effect-icon-0-thick') as Mesh;
    const bar = scene.getObjectByName('effect-bar-0-thick') as Mesh;
    expect(icon).toBeDefined();
    expect(bar.scale.x).toBe(0.5);
    expect(bar.position.x).toBeGreaterThan(icon.position.x);
    expect(scene.getObjectByName('effect-icon-0-drunk')).toBeDefined();
    expect((scene.getObjectByName('effect-bar-0-drunk') as Mesh).scale.x).toBe(1);
    expect(scene.getObjectByName('drunk-marker-0')).toBeUndefined();
    expect(scene.children).toHaveLength(2);
    state.tick += 5;
    badges.update(state);
    expect(scene.getObjectByName('drunk-marker-0')).toBeUndefined();
    expect(((icon.material as MeshBasicMaterial).color.r > 1)).toBe(look === 'neon');
    state.worms[0].effects = [{ kind: 'thick', ticksLeft: BONUS_DURATION_TICKS }];
    badges.update(state);
    expect(bar.scale.x).toBe(1);
    expect(scene.getObjectByName('drunk-marker-0')).toBeUndefined();
    expect(scene.getObjectByName('effect-badge-0-drunk')).toBeUndefined();
    badges.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it.each(['neon', 'oldschool'] as const)('draws three distinct classes in %s with the proper glow', (look) => {
    const scene = new Scene();
    const state = createFixture();
    state.pickups = [
      { id: 1, kind: 'fast', position: point(1) },
      { id: 2, kind: 'slow', position: point(2) },
      { id: 3, kind: 'clear-board', position: point(3) },
    ];
    const markers = new Bonuses(scene, lookFeatures(look, 'high'));
    markers.update(state);
    expect(scene.children.map((mesh) => mesh.name)).toEqual(['pickup-good', 'pickup-bad', 'pickup-global']);
    const meshes = scene.children as Mesh[];
    expect(new Set(meshes.map((mesh) => mesh.geometry.attributes.position.count)).size).toBe(3);
    for (const mesh of meshes) {
      expect(mesh.material).toBeInstanceOf(MeshBasicMaterial);
      const { r, g, b } = (mesh.material as MeshBasicMaterial).color;
      expect(Math.max(r, g, b) > 1).toBe(look === 'neon');
    }
    state.pickups.shift();
    markers.update(state);
    expect(scene.children.map((mesh) => mesh.position.x)).toEqual([2, 3]);
    markers.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it.each<[BonusKind, number[]]>([['fast', [0]], ['thick', [1]], ['clear-board', [0, 1]]])(
    'pulses and sends trails only to living %s targets in both looks', (kind, targets) => {
      const state = createFixture();
      state.worms.push({ ...state.worms[1], slot: 2, alive: false });
      const event: SimEvent = { type: 'pickup', kind, worm: 0, tick: state.tick, targets: [], position: point(10, 20) };
      for (const look of ['neon', 'oldschool'] as const) {
        const scene = new Scene();
        const effects = new Effects(scene, lookFeatures(look, 'high'), 'high');
        effects.emit([event], state, 100);
        for (const slot of targets) {
          expect(scene.getObjectByName(`pickup-pulse-${slot}`)).toBeDefined();
          const trail = scene.getObjectByName(`pickup-trail-${slot}`) as Group;
          expect(trail).toBeDefined();
          expect(trail.children[0].position.x).toBe(10);
          const dot = trail.children[0] as Mesh;
          expect(Math.max(...Object.values((dot.material as MeshBasicMaterial).color.toArray())) > 1)
            .toBe(look === 'neon');
        }
        effects.update(400);
        for (const slot of targets) {
          const trail = scene.getObjectByName(`pickup-trail-${slot}`) as Group;
          expect(trail.children[0].position.x).toBeCloseTo((10 + state.worms[slot].position.x) / 2);
        }
        expect(scene.children).toHaveLength(targets.length * 2);
        effects.update(700);
        expect(scene.children).toHaveLength(0);
        effects.dispose();
      }
    },
  );

  it('re-aims pickup dots at the moving head, the short way across a wrap seam', () => {
    const state = createFixture();
    const event: SimEvent = { type: 'pickup', kind: 'fast', worm: 0, tick: state.tick, targets: [0], position: point(10, 20) };
    state.worms[0].position = point(90, 20);
    const scene = new Scene();
    const effects = new Effects(scene, lookFeatures('neon', 'high'), 'high');
    effects.emit([event], state, 0);
    const dot = () => scene.getObjectByName('pickup-trail-0')!.children[0].position;
    effects.update(300, { head: () => point(50, 40) });
    expect([dot().x, dot().y]).toEqual([30, 30]);
    // The head leaves through the right edge and re-enters at the left.
    const wrap = { width: 100, height: 100 };
    effects.update(300, { head: () => point(96, 20), wrap });
    effects.update(300, { head: () => point(6, 20), wrap });
    expect(dot().x).toBeCloseTo(58);
    effects.dispose();
  });

  it('keeps Thick and Thin widths per segment even if the head width changes', () => {
    const scene = new Scene();
    const state = createFixture();
    state.trails = [12, 3.6].map((width, i) => ({
      owner: 0, stroke: 0, tick: i, width, from: point(i * 10), to: point((i + 1) * 10),
    }));
    const trails = new Trails(scene);
    trails.update(state);
    const positions = meshOf(scene).geometry.attributes.position;
    expect(positions.getY(0) - positions.getY(1)).toBeCloseTo(12);
    expect(positions.getY(6) - positions.getY(7)).toBeCloseTo(3.6);
    trails.dispose();
  });

  it('fades only the latest clear and restores geometry and clear marks on rollback', () => {
    const scene = new Scene();
    const state = createFixture();
    state.tick = 10;
    state.trails = [1, 2, 8, 10].map((tick) => ({
      owner: 0, stroke: 0, tick, width: 6, from: point(tick * 10), to: point(tick * 10 + 5),
    }));
    const trails = new Trails(scene);
    const faded = () => meshOf(scene.getObjectByName('cleared-trails') as Group);
    state.clearedBeforeTick = 3;
    trails.update(state);
    expect(faded().geometry.drawRange.count).toBe(12);
    expect(faded().geometry.attributes.position.getX(0)).toBe(10);
    state.clearedBeforeTick = 11;
    trails.update(state);
    expect(scene.children.filter((child) => child instanceof Mesh)).toHaveLength(0);
    expect(faded().geometry.drawRange.count).toBe(12);
    expect(faded().geometry.attributes.position.getX(0)).toBe(80);
    expect(faded().material.opacity).toBe(1);
    state.tick += 5;
    trails.update(state);
    expect(faded().material.opacity).toBeLessThan(1);

    state.tick = 10;
    state.clearedBeforeTick = 3;
    trails.update(state);
    expect(faded().geometry.attributes.position.getX(0)).toBe(10);
    expect(meshOf(scene).geometry.attributes.position.getX(0)).toBe(80);
    state.clearedBeforeTick = 9;
    trails.update(state);
    expect(faded().geometry.drawRange.count).toBe(6);
    expect(faded().geometry.attributes.position.getX(0)).toBe(80);
    state.tick += 60;
    trails.update(state);
    expect(scene.getObjectByName('cleared-trails')).toBeUndefined();
    trails.dispose();
  });

  it('clips a Fast wrap tip using the actual distance traveled, not base speed', () => {
    const state = createFixture();
    Object.assign(state.config, { arenaMode: 'wrap-around' });
    const { arenaWidth: width } = state.config;
    const previous = structuredClone(state);
    previous.tick -= 1;
    previous.worms[0].position = point(width - 1);
    state.worms[0].position = point(2);
    state.worms[0].distance += 3;
    const segment = { tick: state.tick, owner: 0, stroke: 1, width: 6 };
    state.trails = [
      { ...segment, from: point(width - 1), to: point(width) },
      { ...segment, from: point(0), to: point(2) },
    ];
    const scene = new Scene();
    const trails = new Trails(scene);
    trails.update(state, 0.5, previous);
    const ribbon = meshOf(scene);
    expect(ribbon.geometry.drawRange.count).toBe(12);
    expect(ribbon.geometry.attributes.position.getX(8)).toBeCloseTo(0.5);
    trails.dispose();
  });
});
