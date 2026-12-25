import { Color, Mesh, MeshBasicMaterial, MeshStandardMaterial, Scene, ShapeGeometry } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { lookFeatures } from '../../src/render/look';
import { Obstacles } from '../../src/render/obstacles';
import { HEAD_RADIUS, OBSTACLE_LENGTH, OBSTACLE_WIDTH } from '../../src/sim/constants';

const point = (x: number, y: number) => ({ x, y, z: 0 });

describe.each(['neon', 'oldschool'] as const)('obstacles in %s', (look) => {
  it.each([OBSTACLE_WIDTH, OBSTACLE_WIDTH * 1.6])(
    'matches the sim kill extent minus the head radius at width %s',
    (width) => {
      const scene = new Scene();
      const obstacles = new Obstacles(scene, lookFeatures(look, 'high'));
      const state = createFixture();
      state.obstacles = [{ from: point(100, 150), to: point(100 + OBSTACLE_LENGTH, 150), width }];
      obstacles.update(state);
      const mesh = scene.getObjectByName('obstacle') as Mesh<ShapeGeometry>;
      const halfLength = OBSTACLE_LENGTH / 2;
      const killExtent = HEAD_RADIUS + width / 2;
      const drawnExtent = killExtent - HEAD_RADIUS;
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox!;
      expect(mesh.position.x).toBe(100 + halfLength);
      expect(mesh.position.y).toBe(150);
      expect(mesh.rotation.z).toBe(0);
      expect(bounds.min.y).toBeCloseTo(-drawnExtent);
      expect(bounds.max.y).toBeCloseTo(drawnExtent);
      expect(bounds.min.x).toBeCloseTo(-halfLength - drawnExtent);
      expect(bounds.max.x).toBeCloseTo(halfLength + drawnExtent);
      const shape = mesh.geometry.parameters.shapes instanceof Array
        ? mesh.geometry.parameters.shapes[0]
        : mesh.geometry.parameters.shapes;
      const corners = shape.getPoints(24).filter(({ x, y }) => Math.abs(x) > halfLength && Math.abs(y) > 0.01);
      expect(corners.length).toBeGreaterThan(10);
      for (const { x, y } of corners) {
        expect(Math.hypot(Math.abs(x) - halfLength, y)).toBeCloseTo(drawnExtent);
      }
      obstacles.dispose();
    },
  );

  it('draws a sized and oriented capsule with bloom only in neon', () => {
    const scene = new Scene();
    const features = lookFeatures(look, 'high');
    const obstacles = new Obstacles(scene, features);
    const state = createFixture();
    state.obstacles = [{ from: point(10, 20), to: point(40, 60), width: 8 }];
    obstacles.update(state);
    const mesh = scene.getObjectByName('obstacle') as Mesh<ShapeGeometry, MeshBasicMaterial | MeshStandardMaterial>;
    expect(mesh.position.x).toBe(25);
    expect(mesh.position.y).toBe(40);
    expect(mesh.position.z).toBe(0.05);
    expect(mesh.rotation.z).toBeCloseTo(Math.atan2(40, 30));
    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox!;
    expect(bounds.min.x).toBeCloseTo(-29);
    expect(bounds.max.x).toBeCloseTo(29);
    expect(bounds.min.y).toBeCloseTo(-4);
    expect(bounds.max.y).toBeCloseTo(4);
    const points = mesh.geometry.parameters.shapes instanceof Array
      ? mesh.geometry.parameters.shapes[0].getPoints(24)
      : mesh.geometry.parameters.shapes.getPoints(24);
    const endPoints = points.filter(({ x, y }) => Math.abs(x) > 25 && Math.abs(y) > 0.01);
    expect(endPoints.length).toBeGreaterThan(10);
    for (const { x, y } of endPoints) {
      expect(Math.hypot(Math.abs(x) - 25, y)).toBeCloseTo(4);
    }
    expect(scene.getObjectByName('obstacle-glow')).toBeUndefined();
    expect(mesh.material.color).toEqual(new Color('#ffb17a'));
    if (look === 'neon') {
      expect(mesh.material).toBeInstanceOf(MeshStandardMaterial);
      const material = mesh.material as MeshStandardMaterial;
      expect(material.emissive).toEqual(new Color('#ffb17a'));
      expect(material.emissiveIntensity).toBe(2);
    } else {
      expect(mesh.material).toBeInstanceOf(MeshBasicMaterial);
      expect(mesh.material).not.toHaveProperty('emissive');
    }
    obstacles.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('rebuilds and disposes on layout, round or tick regression, including another match', () => {
    const scene = new Scene();
    const obstacles = new Obstacles(scene, lookFeatures(look, 'high'));
    const state = createFixture();
    state.obstacles = [{ from: point(10, 20), to: point(40, 60), width: 8 }];
    obstacles.update(state);
    const first = scene.getObjectByName('obstacle') as Mesh<ShapeGeometry, MeshBasicMaterial | MeshStandardMaterial>;
    const disposeGeometry = vi.spyOn(first.geometry, 'dispose');
    const disposeMaterial = vi.spyOn(first.material, 'dispose');
    obstacles.update(structuredClone(state));
    expect(scene.getObjectByName('obstacle')).toBe(first);
    state.obstacles[0] = { ...state.obstacles[0], width: 15 };
    obstacles.update(state);
    expect(disposeGeometry).toHaveBeenCalledOnce();
    expect(disposeMaterial).toHaveBeenCalledOnce();
    expect(scene.getObjectByName('obstacle')).not.toBe(first);
    const second = scene.getObjectByName('obstacle');
    state.round += 1;
    obstacles.update(state);
    expect(scene.getObjectByName('obstacle')).not.toBe(second);
    const third = scene.getObjectByName('obstacle');
    state.tick -= 1;
    obstacles.update(state);
    expect(scene.getObjectByName('obstacle')).not.toBe(third);
    state.obstacles = [];
    obstacles.update(state);
    expect(scene.children).toHaveLength(0);
    obstacles.dispose();
  });
});
