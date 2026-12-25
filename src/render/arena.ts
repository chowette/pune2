import {
  Color, LineBasicMaterial, Line, LineSegments, BufferGeometry, OrthographicCamera,
  Mesh, MeshBasicMaterial, PlaneGeometry, Scene, Vector3,
} from 'three/webgpu';
import { lookFeatures, type LookFeatures } from './look';
import type { MatchConfig } from '../sim/types';
import { arenaViewHeight } from './arena-framing';
import { createBackdrop } from './backdrop';

/** The simulation's flat arena occupies [0, width] × [0, height]. */
export function createArena(
  width: number, height: number, features: LookFeatures = lookFeatures('neon', 'high'),
  mode: MatchConfig['arenaMode'] = 'walls',
) {
  const scene = new Scene();
  scene.background = new Color('#080d16');
  const geometry = new BufferGeometry().setFromPoints([
    new Vector3(0, 0, 0), new Vector3(width, 0, 0),
    new Vector3(width, height, 0), new Vector3(0, height, 0), new Vector3(0, 0, 0),
  ]);
  const material = new LineBasicMaterial({ color: features.glow ? '#7dd8ff' : '#8195aa' });
  if (features.glow) material.color.multiplyScalar(1.5);
  if (mode === 'walls') {
    const wall = new Line(geometry, material);
    wall.name = 'wall';
    scene.add(wall);
  }
  const extras: { geometry: BufferGeometry; material: LineBasicMaterial | MeshBasicMaterial }[] = [];
  const backdrop = createBackdrop();
  backdrop.mesh.position.set(width / 2, height / 2, -0.5);
  scene.add(backdrop.mesh);

  // Hides the backdrop inside the arena.
  const fillGeometry = new PlaneGeometry(width, height);
  const fillMaterial = new MeshBasicMaterial({ color: '#080d16' });
  const fill = new Mesh(fillGeometry, fillMaterial);
  fill.position.set(width / 2, height / 2, -0.3);
  fill.name = 'arena-fill';
  scene.add(fill);
  extras.push({ geometry: fillGeometry, material: fillMaterial });

  if (features.grid) {
    const points: Vector3[] = [];
    const spacing = Math.max(width, height) / 20;
    for (let x = spacing; x < width; x += spacing) {
      points.push(new Vector3(x, 0, -0.2), new Vector3(x, height, -0.2));
    }
    for (let y = spacing; y < height; y += spacing) {
      points.push(new Vector3(0, y, -0.2), new Vector3(width, y, -0.2));
    }
    const gridGeometry = new BufferGeometry().setFromPoints(points);
    const gridMaterial = new LineBasicMaterial({ color: '#182b3a' });
    const grid = new LineSegments(gridGeometry, gridMaterial);
    grid.name = 'grid';
    scene.add(grid);
    extras.push({ geometry: gridGeometry, material: gridMaterial });
  }

  if (features.glow && mode === 'walls') {
    const thickness = Math.max(width, height) * 0.008;
    for (const [x, y, w, h] of [
      [width / 2, 0, width, thickness], [width / 2, height, width, thickness],
      [0, height / 2, thickness, height], [width, height / 2, thickness, height],
    ]) {
      const glowGeometry = new PlaneGeometry(w, h);
      const glowMaterial = new MeshBasicMaterial({ color: '#2b9bc9', transparent: true, opacity: 0.16, depthWrite: false });
      const glow = new Mesh(glowGeometry, glowMaterial);
      glow.name = 'wall-glow';
      glow.position.set(x, y, -0.1);
      scene.add(glow);
      extras.push({ geometry: glowGeometry, material: glowMaterial });
    }
  }
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  camera.position.set(width / 2, height / 2, 100);
  camera.lookAt(width / 2, height / 2, 0);

  function resize(viewWidth: number, viewHeight: number) {
    const aspect = viewWidth / viewHeight;
    const halfHeight = arenaViewHeight(width, height, aspect) / 2;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    backdrop.mesh.scale.set(2 * halfHeight * aspect, 2 * halfHeight, 1);
  }

  return {
    scene, camera, resize,
    recolor: backdrop.repaint,
    dispose() {
      backdrop.dispose();
      geometry.dispose();
      material.dispose();
      for (const extra of extras) {
        extra.geometry.dispose();
        extra.material.dispose();
      }
      scene.clear();
    },
  };
}
