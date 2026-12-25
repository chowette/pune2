import type { Camera, Scene } from 'three/webgpu';
import type { RenderGlow, RenderLook } from './types';

export interface LookFeatures {
  grid: boolean;
  glow: boolean;
  bloom: boolean;
  bloomStrength: number;
  headLights: boolean;
  effects: boolean;
}

/** Presentation only: never feeds back into the simulation. */
export function lookFeatures(look: RenderLook, glow: RenderGlow): LookFeatures {
  const neon = look === 'neon';
  return {
    grid: neon,
    glow: neon,
    bloom: neon && glow !== 'off',
    bloomStrength: neon ? { off: 0, low: 0.6, high: 1 }[glow] : 0,
    headLights: neon,
    effects: neon,
  };
}

export interface BloomPipeline {
  render(): void;
  dispose(): void;
}

export type BloomFactory = (scene: Scene, camera: Camera, strength: number) => BloomPipeline;

/** Owns the optional post pass; oldschool and glow off never invoke the factory. */
export class LookController {
  private look: RenderLook = 'neon';
  private glow: RenderGlow = 'high';
  private scene?: Scene;
  private camera?: Camera;
  private pipeline?: BloomPipeline;

  constructor(private readonly createBloom: BloomFactory) {}

  get features(): LookFeatures { return lookFeatures(this.look, this.glow); }

  setScene(scene?: Scene, camera?: Camera): void {
    if (scene === this.scene && camera === this.camera) return;
    this.scene = scene;
    this.camera = camera;
    this.rebuild();
  }

  setLook(look: RenderLook): void {
    if (look === this.look) return;
    this.look = look;
    this.rebuild();
  }

  setGlow(glow: RenderGlow): void {
    if (glow === this.glow) return;
    this.glow = glow;
    this.rebuild();
  }

  render(): boolean {
    if (!this.pipeline) return false;
    this.pipeline.render();
    return true;
  }

  dispose(): void {
    this.pipeline?.dispose();
    this.pipeline = undefined;
    this.scene = undefined;
    this.camera = undefined;
  }

  private rebuild(): void {
    this.pipeline?.dispose();
    this.pipeline = undefined;
    const features = this.features;
    if (features.bloom && this.scene && this.camera) {
      this.pipeline = this.createBloom(this.scene, this.camera, features.bloomStrength);
    }
  }
}
