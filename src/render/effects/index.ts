import { CircleGeometry, Group, Mesh, MeshBasicMaterial, Scene } from 'three/webgpu';
import type { ReadonlySimState, SimEvent } from '../../sim/types';
import type { LookFeatures } from '../look';
import { PERFORMANCE } from '../performance';
import type { RenderPerformance } from '../types';
import { PickupPulses } from './pickup-pulse';
import { PickupTrails, type PickupAim } from './pickup-trail';

interface Burst {
  group: Group;
  materials: MeshBasicMaterial[];
  particles: { mesh: Mesh; material: MeshBasicMaterial; vx: number; vy: number; duration: number }[];
  start: number;
  duration: number;
}

/** Short-lived presentation objects, spawned exclusively by simulation events. */
export class Effects {
  private readonly geometry = new CircleGeometry(1, 8);
  private readonly bursts: Burst[] = [];
  private readonly pickupPulses: PickupPulses;
  private readonly pickupTrails: PickupTrails;

  constructor(
    private readonly scene: Scene,
    private readonly features: LookFeatures,
    private performance: RenderPerformance,
    private readonly flashTrail: (owner: number, now: number) => void = () => {},
    private readonly random: () => number = Math.random,
  ) {
    this.pickupPulses = new PickupPulses(scene, features);
    this.pickupTrails = new PickupTrails(scene, features);
  }

  setPerformance(performance: RenderPerformance): void {
    if (performance === this.performance) return;
    this.performance = performance;
    this.clear();
  }

  emit(events: readonly SimEvent[], state: ReadonlySimState, now: number): void {
    for (const event of events) {
      if (event.type === 'pickup') {
        this.pickupPulses.emit(event, state, now);
        this.pickupTrails.emit(event, state, now);
        continue;
      }
      if (!this.features.effects) continue;
      if (event.type !== 'death' && event.type !== 'gap-crossed') continue;
      const worm = state.worms.find((candidate) => candidate.slot === event.worm);
      if (!worm) continue;
      if (event.type === 'death') this.flashTrail(event.worm, now);
      const death = event.type === 'death';
      const count = death ? PERFORMANCE[this.performance].deathParticles : PERFORMANCE[this.performance].gapParticles;
      const material = new MeshBasicMaterial({
        color: state.config.slots[event.worm]?.color ?? '#ffffff',
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      });
      material.color.multiplyScalar(2.5);
      const group = new Group();
      group.name = death ? 'death-burst' : 'gap-sparks';
      group.position.set(worm.position.x, worm.position.y, 0.6);
      const particles = [];
      const materials = [material];
      let duration = 0;
      for (let i = 0; i < count; i += 1) {
        // Death draws are presentation-only: direction, size, speed, lifetime.
        const angle = death ? 2 * Math.PI * this.random() : 2 * Math.PI * i / count + (event.tick % 7) * 0.17;
        const size = death ? 1.5 + 3 * this.random() : 4;
        const speed = death ? 39 + 48 * this.random() : 35 * (0.65 + (i % 3) * 0.2);
        const particleDuration = death ? 350 + 300 * this.random() : 400;
        const particleMaterial = death && i > 0 ? material.clone() : material;
        if (particleMaterial !== material) materials.push(particleMaterial);
        const mesh = new Mesh(this.geometry, particleMaterial);
        mesh.rotation.z = angle;
        mesh.scale.set(size, death ? size : 1.2, 1);
        group.add(mesh);
        particles.push({ mesh, material: particleMaterial, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, duration: particleDuration });
        duration = Math.max(duration, particleDuration);
      }
      this.scene.add(group);
      this.bursts.push({ group, materials, particles, start: now, duration });
      // Bound the scene even if a large batch of events arrives in one frame.
      if (this.bursts.length > 32) this.remove(this.bursts.shift()!);
    }
  }

  update(now: number, aim?: PickupAim): void {
    this.pickupPulses.update(now);
    this.pickupTrails.update(now, aim);
    for (let i = this.bursts.length - 1; i >= 0; i -= 1) {
      const burst = this.bursts[i];
      const elapsed = Math.max(0, now - burst.start);
      if (elapsed >= burst.duration) {
        this.remove(burst);
        this.bursts.splice(i, 1);
        continue;
      }
      for (const { mesh, material, vx, vy, duration } of burst.particles) {
        mesh.visible = elapsed < duration;
        material.opacity = Math.max(0, 1 - elapsed / duration);
        mesh.position.set(vx * elapsed / 1000, vy * elapsed / 1000, 0);
      }
    }
  }

  clear(): void {
    this.pickupPulses.clear();
    this.pickupTrails.clear();
    for (const burst of this.bursts) this.remove(burst);
    this.bursts.length = 0;
  }

  dispose(): void {
    this.clear();
    this.pickupPulses.dispose();
    this.pickupTrails.dispose();
    this.geometry.dispose();
  }

  private remove(burst: Burst): void {
    this.scene.remove(burst.group);
    for (const material of burst.materials) material.dispose();
  }
}
