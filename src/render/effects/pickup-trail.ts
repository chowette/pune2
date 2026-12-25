import { CircleGeometry, Group, Mesh, MeshBasicMaterial, Scene } from 'three/webgpu';
import { bonusTargets } from '../../sim/bonuses/types';
import type { ReadonlySimState, SimEvent, Vec3, WormState } from '../../sim/types';
import type { LookFeatures } from '../look';

const DURATION_MS = 600;

/** The equivalent offset of smallest size on an axis that wraps every `size` units. */
function shortest(delta: number, size?: number): number {
  return size ? delta - size * Math.round(delta / size) : delta;
}

function within(value: number, size?: number): number {
  return size ? ((value % size) + size) % size : value;
}

/** Arena position of a target's head as drawn this frame; `wrap` is set when the edges are joined. */
export interface PickupAim {
  head(slot: number): { x: number; y: number } | undefined;
  readonly wrap?: { readonly width: number; readonly height: number };
}

/** Presentation-only dots travel from the event's copied pickup position to each target, following it. */
export class PickupTrails {
  private readonly geometry = new CircleGeometry(2.5, 8);
  private readonly trails: {
    group: Group; material: MeshBasicMaterial; slot: number; from: Vec3; to: { x: number; y: number }; start: number;
  }[] = [];

  constructor(private readonly scene: Scene, private readonly features: LookFeatures) {}

  emit(event: Extract<SimEvent, { type: 'pickup' }>, state: ReadonlySimState, now: number): void {
    for (const worm of bonusTargets(event.kind, event.worm, state.worms as readonly WormState[])) {
      const material = new MeshBasicMaterial({
        color: state.config.slots[worm.slot]?.color ?? '#ffffff', transparent: true, depthWrite: false, toneMapped: false,
      });
      if (this.features.glow) material.color.multiplyScalar(2.5);
      const group = new Group();
      group.name = `pickup-trail-${worm.slot}`;
      const count = this.features.effects ? 5 : 3;
      for (let i = 0; i < count; i += 1) {
        const dot = new Mesh(this.geometry, material);
        dot.name = `pickup-dot-${i}`;
        group.add(dot);
      }
      this.scene.add(group);
      this.trails.push({ group, material, slot: worm.slot, from: { ...event.position }, to: { ...worm.position }, start: now });
      if (this.trails.length > 64) this.remove(0);
    }
    this.update(now);
  }

  update(now: number, aim?: PickupAim): void {
    for (let i = this.trails.length - 1; i >= 0; i -= 1) {
      const { group, material, slot, from, to, start } = this.trails[i];
      const age = Math.max(0, (now - start) / DURATION_MS);
      if (age >= 1) {
        this.remove(i);
        continue;
      }
      const head = aim?.head(slot);
      const wrap = aim?.wrap;
      if (head) {
        // With joined edges, `to` stays unwrapped so that crossing a seam does not make the dots jump.
        to.x += shortest(head.x - to.x, wrap?.width);
        to.y += shortest(head.y - to.y, wrap?.height);
      }
      group.children.forEach((dot, index) => {
        const t = Math.max(0, age - index * 0.06);
        dot.position.set(within(from.x + (to.x - from.x) * t, wrap?.width),
          within(from.y + (to.y - from.y) * t, wrap?.height), 0.7);
        dot.scale.setScalar(1 - index * 0.12);
      });
      material.opacity = 1 - age * 0.5;
    }
  }

  clear(): void {
    while (this.trails.length) this.remove(this.trails.length - 1);
  }

  dispose(): void {
    this.clear();
    this.geometry.dispose();
  }

  private remove(index: number): void {
    const [{ group, material }] = this.trails.splice(index, 1);
    this.scene.remove(group);
    material.dispose();
  }
}
