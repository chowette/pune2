import { CircleGeometry, Mesh, MeshBasicMaterial, Scene } from 'three/webgpu';
import { PICKUP_RADIUS } from '../sim/bonuses/constants';
import { BONUS_CLASS } from '../sim/bonuses/types';
import type { ReadonlySimState } from '../sim/types';
import type { LookFeatures } from './look';
import { PICKUP_STYLE } from './pickup-style';

export { PICKUP_STYLE } from './pickup-style';

/** Board markers are visible in either look. Class is encoded by shape as well as color. */
export class Bonuses {
  private readonly markers = new Map<number, Mesh<CircleGeometry, MeshBasicMaterial>>();

  constructor(private readonly scene: Scene, private readonly features: LookFeatures) {}

  update(state: ReadonlySimState): void {
    const seen = new Set<number>();
    for (const { id, kind, position } of state.pickups) {
      seen.add(id);
      const category = BONUS_CLASS[kind];
      const name = `pickup-${category}`;
      let marker = this.markers.get(id);
      // A rolled-back spawn can reuse its tick with a different class.
      if (marker && marker.name !== name) {
        this.remove(id, marker);
        marker = undefined;
      }
      if (!marker) {
        const { color, sides } = PICKUP_STYLE[category];
        const material = new MeshBasicMaterial({ color, toneMapped: false });
        if (this.features.glow) material.color.multiplyScalar(2.5);
        marker = new Mesh(new CircleGeometry(PICKUP_RADIUS, sides, Math.PI / 2), material);
        marker.name = name;
        this.markers.set(id, marker);
        this.scene.add(marker);
      }
      marker.position.set(position.x, position.y, 0.4);
    }
    for (const [id, marker] of this.markers) if (!seen.has(id)) this.remove(id, marker);
  }

  dispose(): void {
    for (const [id, marker] of this.markers) this.remove(id, marker);
  }

  private remove(id: number, marker: Mesh<CircleGeometry, MeshBasicMaterial>): void {
    this.scene.remove(marker);
    marker.geometry.dispose();
    marker.material.dispose();
    this.markers.delete(id);
  }
}
