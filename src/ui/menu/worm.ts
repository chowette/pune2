import './worm.css';

/** Decorative artwork; the adjacent checkbox supplies the accessible state. */
export function createWormArt(doc: Document): HTMLSpanElement {
  const art = doc.createElement('span');
  art.className = 'worm-art';
  art.setAttribute('aria-hidden', 'true');

  for (const state of ['awake', 'asleep']) {
    const scene = doc.createElement('span');
    scene.className = `worm-art__${state}`;
    const ground = doc.createElement('span');
    ground.className = 'worm-art__ground';
    scene.append(ground);
    const figures = state === 'awake' ? [''] : ['1', '2', '3'];
    for (const z of figures) {
      const figure = doc.createElement('span');
      figure.className = z ? `worm-art__figure worm-art__z worm-art__z--${z}` : 'worm-art__figure';
      const fill = doc.createElement('span');
      fill.className = 'worm-art__fill';
      const ink = doc.createElement('span');
      ink.className = 'worm-art__ink';
      figure.append(fill, ink);
      scene.append(figure);
    }
    art.append(scene);
  }
  return art;
}
