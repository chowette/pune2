import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Scene } from 'three/webgpu';
import { BONUS_DURATION_TICKS } from '../../sim/bonuses/constants';
import { BONUS_CLASS, BONUS_KINDS } from '../../sim/bonuses/types';
import type { BonusKind, ReadonlySimState } from '../../sim/types';
import { PICTOGRAM_STROKE_WIDTH, PICTOGRAMS } from '../bonus-pictograms';
import { PICKUP_STYLE } from '../bonuses';
import type { LookFeatures } from '../look';

type Badge = {
  group: Group;
  icon: Mesh<BufferGeometry, MeshBasicMaterial>;
  bar: Mesh<PlaneGeometry, MeshBasicMaterial>;
};

function pictogram(kind: BonusKind): BufferGeometry {
  const positions: number[] = [];
  for (const [ax, ay, bx, by, thickness = PICTOGRAM_STROKE_WIDTH] of PICTOGRAMS[kind]) {
    const dx = bx - ax;
    const dy = by - ay;
    const scale = thickness / (2 * Math.hypot(dx, dy));
    const x = -dy * scale;
    const y = dx * scale;
    positions.push(
      ax + x, ay + y, 0, ax - x, ay - y, 0, bx + x, by + y, 0,
      bx + x, by + y, 0, ax - x, ay - y, 0, bx - x, by - y, 0,
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  return geometry;
}

/** Reconciled from the current snapshot, so timer rollback needs no renderer history. */
export class EffectBadges {
  private readonly badges = new Map<string, Badge>();

  constructor(private readonly scene: Scene, private readonly features: LookFeatures) {}

  update(state: ReadonlySimState): void {
    const seen = new Set<string>();
    for (const worm of state.worms) {
      if (!worm.alive) continue;
      const active = BONUS_KINDS.filter((kind) =>
        worm.effects.some((effect) => effect.kind === kind && effect.ticksLeft > 0));
      active.forEach((kind, index) => {
        const key = `${worm.slot}-${kind}`;
        seen.add(key);
        let badge = this.badges.get(key);
        if (!badge) {
          badge = this.createBadge(kind, worm.slot);
          this.badges.set(key, badge);
        }
        const remaining = Math.max(...worm.effects.filter((effect) => effect.kind === kind)
          .map((effect) => effect.ticksLeft));
        badge.bar.scale.x = Math.min(1, remaining / BONUS_DURATION_TICKS);
        badge.bar.position.x = 7 + 7 * badge.bar.scale.x;
        badge.group.position.set(worm.position.x - (active.length - 1) * 17 + index * 34,
          worm.position.y + worm.headRadius + 14, 0.8);
      });
    }
    for (const [key, badge] of this.badges) if (!seen.has(key)) this.removeBadge(key, badge);
  }

  dispose(): void {
    for (const [key, badge] of this.badges) this.removeBadge(key, badge);
  }

  private createBadge(kind: BonusKind, slot: number): Badge {
    const style = PICKUP_STYLE[BONUS_CLASS[kind]];
    const iconMaterial = new MeshBasicMaterial({ color: style.color, toneMapped: false });
    const barMaterial = new MeshBasicMaterial({ color: style.color, toneMapped: false });
    if (this.features.glow) {
      iconMaterial.color.multiplyScalar(2.5);
      barMaterial.color.multiplyScalar(2.5);
    }
    const icon = new Mesh(pictogram(kind), iconMaterial);
    icon.name = `effect-icon-${slot}-${kind}`;
    const bar = new Mesh(new PlaneGeometry(14, 3), barMaterial);
    bar.name = `effect-bar-${slot}-${kind}`;
    const group = new Group();
    group.name = `effect-badge-${slot}-${kind}`;
    group.add(icon, bar);
    this.scene.add(group);
    return { group, icon, bar };
  }

  private removeBadge(key: string, badge: Badge): void {
    this.scene.remove(badge.group);
    badge.icon.geometry.dispose();
    badge.icon.material.dispose();
    badge.bar.geometry.dispose();
    badge.bar.material.dispose();
    this.badges.delete(key);
  }

}
