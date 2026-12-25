import { Mesh, MeshBasicMaterial, RingGeometry, Scene } from 'three/webgpu';
import { bonusTargets } from '../../sim/bonuses/types';
import type { ReadonlySimState, SimEvent, WormState } from '../../sim/types';
import type { LookFeatures } from '../look';

const DURATION_MS = 600;

export class PickupPulses {
  private readonly geometry = new RingGeometry(0.7, 1, 32);
  private readonly pulses: { mesh: Mesh<RingGeometry, MeshBasicMaterial>; start: number; radius: number }[] = [];

  constructor(private readonly scene: Scene, private readonly features: LookFeatures) {}

  emit(event: Extract<SimEvent, { type: 'pickup' }>, state: ReadonlySimState, now: number): void {
    // The shared selector only inspects slot and liveness; never mutate its result here.
    for (const worm of bonusTargets(event.kind, event.worm, state.worms as readonly WormState[])) {
      const material = new MeshBasicMaterial({
        color: state.config.slots[worm.slot]?.color ?? '#ffffff',
        transparent: true, depthWrite: false, toneMapped: false,
      });
      if (this.features.glow) material.color.multiplyScalar(3.5);
      const mesh = new Mesh(this.geometry, material);
      mesh.name = `pickup-pulse-${worm.slot}`;
      mesh.position.set(worm.position.x, worm.position.y, 0.6);
      this.scene.add(mesh);
      this.pulses.push({ mesh, radius: worm.headRadius + 6, start: now });
      if (this.pulses.length > 32) this.remove(0);
    }
  }

  update(now: number): void {
    for (let i = this.pulses.length - 1; i >= 0; i -= 1) {
      const { mesh, start, radius } = this.pulses[i];
      const age = Math.max(0, (now - start) / DURATION_MS);
      if (age >= 1) this.remove(i);
      else {
        mesh.scale.setScalar(radius + 36 * age);
        mesh.material.opacity = 1 - age;
      }
    }
  }

  clear(): void {
    while (this.pulses.length) this.remove(this.pulses.length - 1);
  }

  dispose(): void {
    this.clear();
    this.geometry.dispose();
  }

  private remove(index: number): void {
    const [{ mesh }] = this.pulses.splice(index, 1);
    this.scene.remove(mesh);
    mesh.material.dispose();
  }
}
