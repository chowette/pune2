import { Mesh, MeshBasicMaterial, MeshStandardMaterial, Scene, Shape, ShapeGeometry } from 'three/webgpu';
import type { ReadonlySimState } from '../sim/types';
import { lookFeatures, type LookFeatures } from './look';
import { createTrailMaterial } from './materials';

/** Owns the current layout; a renderer can outlive a round or even a match. */
export class Obstacles {
  private readonly meshes: Mesh<ShapeGeometry, MeshBasicMaterial | MeshStandardMaterial>[] = [];
  private key = '';
  private round = -1;
  private tick = -1;

  constructor(
    private readonly scene: Scene,
    private readonly features: LookFeatures = lookFeatures('neon', 'high'),
  ) {}

  update(state: ReadonlySimState): void {
    const key = JSON.stringify(state.obstacles.map(({ from, to, width }) =>
      [from.x, from.y, to.x, to.y, width]));
    if (key === this.key && state.round === this.round && state.tick >= this.tick) {
      this.tick = state.tick;
      return;
    }
    this.reset();
    this.key = key;
    this.round = state.round;
    this.tick = state.tick;
    for (const obstacle of state.obstacles) {
      const dx = obstacle.to.x - obstacle.from.x;
      const dy = obstacle.to.y - obstacle.from.y;
      const length = Math.hypot(dx, dy);
      if (length === 0) continue;
      const radius = obstacle.width / 2;
      const halfLength = length / 2;
      const shape = new Shape();
      shape.moveTo(-halfLength, -radius);
      shape.lineTo(halfLength, -radius);
      shape.absarc(halfLength, 0, radius, -Math.PI / 2, Math.PI / 2, false);
      shape.lineTo(-halfLength, radius);
      shape.absarc(-halfLength, 0, radius, Math.PI / 2, 3 * Math.PI / 2, false);
      shape.closePath();
      const mesh = new Mesh(
        new ShapeGeometry(shape, 24),
        createTrailMaterial('#ffb17a', this.features),
      );
      mesh.name = 'obstacle';
      mesh.position.set((obstacle.from.x + obstacle.to.x) / 2, (obstacle.from.y + obstacle.to.y) / 2, 0.05);
      mesh.rotation.z = Math.atan2(dy, dx);
      this.scene.add(mesh);
      this.meshes.push(mesh);
    }
  }

  private reset(): void {
    for (const mesh of this.meshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.meshes.length = 0;
  }

  dispose(): void { this.reset(); }
}
