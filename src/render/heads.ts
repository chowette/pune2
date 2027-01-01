import { CircleGeometry, Color, Mesh, MeshBasicMaterial, PointLight, Scene } from 'three/webgpu';
import type { ReadonlySimState } from '../sim/types';
import { DEAD_GREY, DeathFade, deathGlow } from './fade';
import { lookFeatures, type LookFeatures } from './look';
import { headCopies, interpolateWrapped } from './wrap';

function previousWorm(
  previous: ReadonlySimState, current: ReadonlySimState, worm: ReadonlySimState['worms'][number], alpha: number,
): ReadonlySimState['worms'][number] | undefined {
  const blend = Math.max(0, Math.min(1, alpha));
  const { arenaMode, arenaWidth, arenaHeight } = current.config;
  return blend < 1 && current.round === previous.round && current.tick >= previous.tick &&
    arenaMode === previous.config.arenaMode &&
    arenaWidth === previous.config.arenaWidth && arenaHeight === previous.config.arenaHeight
    ? previous.worms.find((candidate) => candidate.slot === worm.slot)
    : undefined;
}

/** Fraction of the current tick's path the head has covered, or null when it is drawn at its latest position. */
export function headProgress(
  previous: ReadonlySimState, current: ReadonlySimState, worm: ReadonlySimState['worms'][number], alpha: number,
): number | null {
  return previousWorm(previous, current, worm, alpha) ? Math.max(0, Math.min(1, alpha)) : null;
}

/** Head position at the render fraction, following the shortest path across wrap seams. */
export function interpolatedHead(
  previous: ReadonlySimState, current: ReadonlySimState, worm: ReadonlySimState['worms'][number], alpha: number,
): { x: number; y: number } {
  const old = previousWorm(previous, current, worm, alpha);
  if (!old) return worm.position;
  const blend = Math.max(0, Math.min(1, alpha));
  const { arenaMode, arenaWidth, arenaHeight } = current.config;
  if (arenaMode === 'wrap-around') return interpolateWrapped(old.position, worm.position, blend, arenaWidth, arenaHeight);
  return {
    x: old.position.x + (worm.position.x - old.position.x) * blend,
    y: old.position.y + (worm.position.y - old.position.y) * blend,
  };
}

export class Heads {
  private readonly heads = new Map<number, Mesh<CircleGeometry, MeshBasicMaterial>>();
  private readonly copies = new Map<number, Mesh<CircleGeometry, MeshBasicMaterial>[]>();
  private readonly grey = new Color(DEAD_GREY);

  constructor(
    private readonly scene: Scene,
    private readonly features: LookFeatures = lookFeatures('neon', 'high'),
    private readonly fade = new DeathFade(),
  ) {}

  update(previous: ReadonlySimState, current: ReadonlySimState, alpha: number): void {
    const amounts = this.fade.update(current);
    const slots = new Set(current.worms.map((worm) => worm.slot));
    for (const [slot, mesh] of this.heads) {
      if (!slots.has(slot)) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        this.heads.delete(slot);
        this.removeCopies(slot);
      }
    }
    for (const worm of current.worms) {
      let mesh = this.heads.get(worm.slot);
      if (!mesh) {
        mesh = new Mesh(new CircleGeometry(1, 48), new MeshBasicMaterial());
        if (this.features.headLights) {
          const light = new PointLight('#ffffff', 150, 100, 2);
          light.name = 'head-light';
          light.position.z = 2;
          mesh.add(light);
        }
        this.heads.set(worm.slot, mesh);
        this.scene.add(mesh);
      }
      const { arenaMode, arenaWidth, arenaHeight } = current.config;
      const position = interpolatedHead(previous, current, worm, alpha);
      mesh.position.set(position.x, position.y, 0.3);
      mesh.scale.setScalar(worm.headRadius);
      const amount = amounts.get(worm.slot) ?? 0;
      mesh.material.color.set(current.config.slots[worm.slot]?.color ?? '#ffffff').lerp(this.grey, amount);
      // Hidden through the shared material: it covers the wrap copies and keeps the scene's light count stable.
      mesh.material.visible = !worm.cleared;
      const light = mesh.getObjectByName('head-light');
      if (light instanceof PointLight) {
        light.color.copy(mesh.material.color);
        light.intensity = worm.cleared ? 0 : 150 * deathGlow(amount);
      }
      const offsets = arenaMode === 'wrap-around'
        ? headCopies({ ...position, z: 0 }, worm.headRadius, arenaWidth, arenaHeight) : [];
      const copies = this.copies.get(worm.slot) ?? [];
      while (copies.length > offsets.length) this.scene.remove(copies.pop()!);
      while (copies.length < offsets.length) {
        const copy = new Mesh(mesh.geometry, mesh.material);
        copy.name = 'head-copy';
        copies.push(copy);
        this.scene.add(copy);
      }
      offsets.forEach((offset, index) => {
        copies[index].position.set(position.x + offset.x, position.y + offset.y, 0.3);
        copies[index].scale.setScalar(worm.headRadius);
      });
      this.copies.set(worm.slot, copies);
    }
  }

  private removeCopies(slot: number): void {
    for (const copy of this.copies.get(slot) ?? []) this.scene.remove(copy);
    this.copies.delete(slot);
  }

  dispose(): void {
    for (const [slot, mesh] of this.heads) {
      this.removeCopies(slot);
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.heads.clear();
  }
}
