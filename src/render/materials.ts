import { MeshBasicMaterial, MeshStandardMaterial } from 'three/webgpu';
import type { LookFeatures } from './look';

/** Standard emissive ribbons can also receive WU3's head lights. */
export function createTrailMaterial(color: string, features: LookFeatures): MeshBasicMaterial | MeshStandardMaterial {
  if (!features.glow) return new MeshBasicMaterial({ color });
  return new MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 2,
    roughness: 1,
    toneMapped: false,
  });
}
