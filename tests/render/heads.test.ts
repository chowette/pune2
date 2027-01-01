import { CircleGeometry, Mesh, MeshBasicMaterial, PointLight, Scene } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { Heads } from '../../src/render/heads';
import { lookFeatures } from '../../src/render/look';

describe('Heads', () => {
  it('keeps the head of a dead worm drawn at its last position', () => {
    const scene = new Scene();
    const heads = new Heads(scene);
    const state = createFixture();
    const dead = state.worms[0];
    dead.alive = false;

    heads.update(state, state, 1);

    expect(scene.children).toHaveLength(state.worms.length);
    expect(scene.children.every((mesh) => mesh.visible)).toBe(true);
    expect(scene.children[0].position.x).toBe(dead.position.x);
    expect(scene.children[0].position.y).toBe(dead.position.y);
    const head = scene.children[0] as Mesh<CircleGeometry>;
    expect(head.geometry.parameters.segments).toBe(48);
    expect(head.scale.x).toBe(dead.headRadius);
    heads.dispose();
  });

  it('stops drawing a cleared dead head, its wrap copies and its light until the worm is alive again', () => {
    const scene = new Scene();
    const heads = new Heads(scene);
    const fixture = createFixture();
    const worm = { ...fixture.worms[0], position: { x: 0, y: 0, z: 0 }, alive: false, cleared: true };
    const state = { ...fixture, config: { ...fixture.config, arenaMode: 'wrap-around' as const }, worms: [worm] };

    heads.update(state, state, 1);

    const meshes = scene.children as Mesh<CircleGeometry, MeshBasicMaterial>[];
    expect(meshes).toHaveLength(4);
    expect(meshes.every((mesh) => !mesh.material.visible)).toBe(true);
    const light = scene.getObjectByName('head-light') as PointLight;
    expect(light.intensity).toBe(0);

    // A rollback can undo both the death and the clear.
    const rolledBack = { ...state, worms: [{ ...worm, alive: true, cleared: undefined }] };
    heads.update(rolledBack, rolledBack, 1);
    expect(meshes.every((mesh) => mesh.material.visible)).toBe(true);
    expect(light.intensity).toBe(150);
    heads.dispose();
  });

  describe.each(['neon', 'oldschool'] as const)('wrapped heads in %s', (look) => {
    it('interpolates across both seams, mirrors corners, and removes copies', () => {
      const scene = new Scene();
      const heads = new Heads(scene, lookFeatures(look, 'high'));
      const fixture = createFixture();
      const config = { ...fixture.config, arenaMode: 'wrap-around' as const, arenaWidth: 100, arenaHeight: 80 };
      const previous = { ...fixture, config, worms: [{ ...fixture.worms[0], position: { x: 98, y: 78, z: 0 }, headRadius: 3 }] };
      const current = { ...fixture, config, worms: [{ ...fixture.worms[0], position: { x: 2, y: 2, z: 0 }, headRadius: 3 }] };
      heads.update(previous, current, 0.5);
      const main = scene.children.find((child) => child.name !== 'head-copy')!;
      expect(main.position.x).toBe(0);
      expect(main.position.y).toBe(0);
      const copies = scene.children.filter((child) => child.name === 'head-copy');
      expect(copies).toHaveLength(3);
      expect(copies.map((copy) => [copy.position.x, copy.position.y])).toEqual([[0, 80], [100, 0], [100, 80]]);
      current.worms[0].position = { x: 40, y: 40, z: 0 };
      heads.update(current, current, 1);
      expect(scene.children.filter((child) => child.name === 'head-copy')).toHaveLength(0);
      current.worms = [];
      heads.update(current, current, 1);
      expect(scene.children).toHaveLength(0);
      heads.dispose();
    });

    it('uses linear interpolation and no mirrors in walls mode, and avoids interpolation across rounds', () => {
      const scene = new Scene();
      const heads = new Heads(scene, lookFeatures(look, 'high'));
      const previous = createFixture();
      const current = createFixture();
      previous.worms[0].position = { x: 1, y: 30, z: 0 };
      current.worms[0].position = { x: 99, y: 30, z: 0 };
      heads.update(previous, current, 0.5);
      expect(scene.children[0].position.x).toBe(50);
      expect(scene.getObjectByName('head-copy')).toBeUndefined();
      current.round += 1;
      heads.update(previous, current, 0.5);
      expect(scene.children[0].position.x).toBe(99);
      heads.dispose();
    });
  });
});
