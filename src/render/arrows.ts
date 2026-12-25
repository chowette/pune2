import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Scene } from 'three/webgpu';
import type { ReadonlySimState } from '../sim/types';
import { lookFeatures, type LookFeatures } from './look';

const SHAFT_LENGTH = 14;
const SHAFT_WIDTH = 2;
const TIP_LENGTH = 7;
const TIP_WIDTH = 8;
const NEON_BOOST = 2;

interface Arrow {
  group: Group;
  shaft: Mesh<PlaneGeometry, MeshBasicMaterial>;
  tip: Mesh<BufferGeometry, MeshBasicMaterial>;
}

/** Heading indicators are presentation-only and follow the interpolated heads. */
export class Arrows {
  private readonly arrows = new Map<number, Arrow>();

  constructor(
    private readonly scene: Scene,
    private readonly features: LookFeatures = lookFeatures('neon', 'high'),
  ) {}

  update(previous: ReadonlySimState, current: ReadonlySimState, alpha: number): void {
    const slots = new Set(current.worms.map((worm) => worm.slot));
    for (const [slot, arrow] of this.arrows) {
      if (!slots.has(slot)) {
        this.remove(arrow);
        this.arrows.delete(slot);
      }
    }

    const blend = Math.max(0, Math.min(1, alpha));
    for (const worm of current.worms) {
      let arrow = this.arrows.get(worm.slot);
      if (!arrow) {
        const material = new MeshBasicMaterial({ toneMapped: false });
        const shaft = new Mesh(new PlaneGeometry(SHAFT_LENGTH, SHAFT_WIDTH), material);
        shaft.name = 'arrow-shaft';
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new Float32BufferAttribute([
          0, -TIP_WIDTH / 2, 0, TIP_LENGTH, 0, 0, 0, TIP_WIDTH / 2, 0,
        ], 3));
        const tip = new Mesh(geometry, material);
        tip.name = 'arrow-tip';
        const group = new Group();
        group.name = 'heading-arrow';
        group.add(shaft, tip);
        arrow = { group, shaft, tip };
        this.arrows.set(worm.slot, arrow);
        this.scene.add(group);
      }

      const old = current.round === previous.round
        ? previous.worms.find((candidate) => candidate.slot === worm.slot)
        : undefined;
      const from = old?.position ?? worm.position;
      const angle = Math.atan2(worm.heading.y, worm.heading.x);
      const fromAngle = old ? Math.atan2(old.heading.y, old.heading.x) : angle;
      const delta = Math.atan2(Math.sin(angle - fromAngle), Math.cos(angle - fromAngle));
      arrow.group.position.set(
        from.x + (worm.position.x - from.x) * blend,
        from.y + (worm.position.y - from.y) * blend,
        0.4,
      );
      arrow.group.rotation.z = fromAngle + delta * blend;
      arrow.group.visible = current.phase === 'start-pause';
      arrow.shaft.position.x = worm.headRadius + SHAFT_LENGTH / 2;
      arrow.tip.position.x = worm.headRadius + SHAFT_LENGTH;
      arrow.shaft.material.color.set(current.config.slots[worm.slot]?.color ?? '#ffffff');
      if (this.features.glow) arrow.shaft.material.color.multiplyScalar(NEON_BOOST);
    }
  }

  private remove(arrow: Arrow): void {
    this.scene.remove(arrow.group);
    arrow.shaft.geometry.dispose();
    arrow.tip.geometry.dispose();
    arrow.shaft.material.dispose();
  }

  dispose(): void {
    for (const arrow of this.arrows.values()) this.remove(arrow);
    this.arrows.clear();
  }
}
