import { RenderPipeline, type Camera, type Scene, type WebGPURenderer } from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { BloomPipeline } from './look';

/** TSL post-processing works with both WebGPU and Three's WebGL2 backend. */
export function createBloom(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: Camera,
  strength: number,
): BloomPipeline {
  const scenePass = pass(scene, camera);
  const color = scenePass.getTextureNode('output');
  const glow = bloom(color, strength, 0.4, 0.15);
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputNode = color.add(glow);
  return {
    render: () => pipeline.render(),
    dispose() {
      pipeline.dispose();
      glow.dispose();
      scenePass.dispose();
    },
  };
}
