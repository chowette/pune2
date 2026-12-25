import {
  Color, DataTexture, LinearFilter, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace,
} from 'three/webgpu';

const SIZE = 256;
// Fractions of a mid-lightness color: the dark end stays just apart from the arena, the light end stays below bloom.
const DARKEST = 0.12;
const LIGHTEST = 0.4;

/** Dark single-hue plasma shown around the arena so that its edges stay visible without walls. */
export function createBackdrop(random: () => number = Math.random) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const texture = new DataTexture(data, SIZE, SIZE);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  const geometry = new PlaneGeometry(1, 1);
  const material = new MeshBasicMaterial({ map: texture });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'backdrop';

  function repaint(): void {
    const base = new Color().setHSL(random(), 0.65, 0.5, SRGBColorSpace).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
    const [fx, fy, fDiagonal, fRadial] = [0, 1, 2, 3].map(() => 4 + random() * 8);
    const [px, py, pDiagonal, pRadial, cx, cy] = [0, 1, 2, 3, 4, 5].map(() => random() * Math.PI * 2);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const u = x / SIZE;
        const v = y / SIZE;
        const wave = Math.sin(u * fx + px) + Math.sin(v * fy + py) + Math.sin((u + v) * fDiagonal + pDiagonal)
          + Math.sin(Math.hypot(u - cx / 7, v - cy / 7) * fRadial + pRadial);
        const level = (wave / 4 + 1) / 2;
        const shade = (DARKEST + (LIGHTEST - DARKEST) * level * level * (3 - 2 * level)) * 255;
        data.set([base.r * shade, base.g * shade, base.b * shade, 255], (y * SIZE + x) * 4);
      }
    }
    texture.needsUpdate = true;
  }
  repaint();

  return {
    mesh, repaint,
    dispose() {
      texture.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
