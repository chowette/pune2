import { Mesh, MeshBasicMaterial, Scene } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { Effects } from '../../src/render/effects';
import { lookFeatures } from '../../src/render/look';
import type { SimEvent } from '../../src/sim/types';

const death: SimEvent = { type: 'death', tick: 144, worm: 0, cause: { kind: 'wall' } };
const gap: SimEvent = { type: 'gap-crossed', tick: 144, worm: 1, gateOwner: 0 };

function meshes(scene: Scene, name: string): Mesh[] {
  return scene.getObjectByName(name)!.children as Mesh[];
}

describe('death burst particles', () => {
  it('uses four injected draws per particle and fades each over its own lifetime', () => {
    const draws = [
      0, 0, 0, 0,
      0.25, 0.5, 0.5, 1,
      ...Array<number>(16).fill(0.5),
    ];
    let index = 0;
    const random = vi.fn(() => draws[index++]);
    const scene = new Scene();
    const effects = new Effects(scene, lookFeatures('neon', 'high'), 'low', undefined, random);
    effects.emit([death], createFixture(), 1000);
    const [first, second] = meshes(scene, 'death-burst');
    const firstMaterial = first.material as MeshBasicMaterial;
    const secondMaterial = second.material as MeshBasicMaterial;
    expect(random).toHaveBeenCalledTimes(24);
    expect(first.rotation.z).toBe(0);
    expect(second.rotation.z).toBeCloseTo(Math.PI / 2);
    expect(first.scale.x).toBe(1.5);
    expect(first.scale.y).toBe(1.5);
    expect(second.scale.x).toBe(3);
    expect(second.scale.y).toBe(3);
    expect(firstMaterial).not.toBe(secondMaterial);

    effects.update(1100);
    expect(first.position.x).toBeCloseTo(3.9);
    expect(first.position.y).toBeCloseTo(0);
    expect(second.position.x).toBeCloseTo(0);
    expect(second.position.y).toBeCloseTo(6.3);
    expect(firstMaterial.opacity).toBeCloseTo(1 - 100 / 350);
    expect(secondMaterial.opacity).toBeCloseTo(1 - 100 / 650);

    effects.update(1350);
    expect(first.visible).toBe(false);
    expect(firstMaterial.opacity).toBe(0);
    expect(second.visible).toBe(true);
    expect(secondMaterial.opacity).toBeCloseTo(1 - 350 / 650);
    expect(scene.getObjectByName('death-burst')).toBeDefined();
    effects.update(1649);
    expect(second.visible).toBe(true);
    expect(scene.getObjectByName('death-burst')).toBeDefined();
    effects.update(1650);
    expect(scene.getObjectByName('death-burst')).toBeUndefined();
    effects.dispose();
  });

  it('produces different particles for different sequences and disposes their materials', () => {
    const scenes = [new Scene(), new Scene()];
    const randoms = [vi.fn(() => 0.1), vi.fn(() => 0.8)];
    const effects = scenes.map((scene, i) => new Effects(scene, lookFeatures('neon', 'high'), 'low', undefined, randoms[i]));
    effects.forEach((effect) => effect.emit([death], createFixture(), 0));
    const first = meshes(scenes[0], 'death-burst')[0];
    const second = meshes(scenes[1], 'death-burst')[0];
    expect(first.rotation.z).not.toBe(second.rotation.z);
    expect(first.scale.x).not.toBe(second.scale.x);
    effects.forEach((effect) => effect.update(100));
    expect(first.position.length()).not.toBeCloseTo(second.position.length());
    expect((first.material as MeshBasicMaterial).opacity).not.toBeCloseTo((second.material as MeshBasicMaterial).opacity);
    const materials = meshes(scenes[0], 'death-burst').map((mesh) => mesh.material as MeshBasicMaterial);
    const dispose = materials.map((material) => vi.spyOn(material, 'dispose'));
    effects.forEach((effect) => effect.dispose());
    dispose.forEach((spy) => expect(spy).toHaveBeenCalledOnce());
    expect(scenes[0].children).toHaveLength(0);
  });

  it('leaves gap sparks deterministic and does not draw random values in oldschool', () => {
    const random = vi.fn(() => 0.5);
    const scene = new Scene();
    const effects = new Effects(scene, lookFeatures('neon', 'high'), 'low', undefined, random);
    effects.emit([gap], createFixture(), 0);
    const [first, second] = meshes(scene, 'gap-sparks');
    expect(random).not.toHaveBeenCalled();
    expect(first.material).toBe(second.material);
    expect(first.scale.x).toBe(4);
    expect(first.scale.y).toBe(1.2);
    const angle = (gap.tick % 7) * 0.17;
    effects.update(100);
    expect(first.position.x).toBeCloseTo(Math.cos(angle) * 35 * 0.65 * 0.1);
    expect(first.position.y).toBeCloseTo(Math.sin(angle) * 35 * 0.65 * 0.1);
    expect((first.material as MeshBasicMaterial).opacity).toBeCloseTo(0.75);
    effects.update(400);
    expect(scene.getObjectByName('gap-sparks')).toBeUndefined();
    effects.dispose();

    const oldschool = new Effects(scene, lookFeatures('oldschool', 'high'), 'low', undefined, random);
    oldschool.emit([death, gap], createFixture(), 0);
    expect(scene.children).toHaveLength(0);
    expect(random).not.toHaveBeenCalled();
    oldschool.dispose();
  });
});
