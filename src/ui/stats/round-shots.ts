import { arenaViewHeight } from '../../render/arena-framing';
import type { Renderer } from '../../render/types';
import type { MatchConfig } from '../../sim/types';
import type { RoundShot } from '../../stats/types';

// Sized for the hover preview; a smaller canvas is copied as is.
const MAX_SHOT_WIDTH = 1280;
// Keeps the boundary walls and their glow inside the crop.
const WALL_PADDING = 1.02;

/** Wrap a renderer so that it keeps a thumbnail of the arena as drawn when each round ends. */
export function recordRoundShots(renderer: Renderer, canvas: HTMLCanvasElement):
{ renderer: Renderer; shots: readonly RoundShot[] } {
  const shots: RoundShot[] = [];
  return {
    shots,
    renderer: {
      ...renderer,
      render(previous, current, alpha, events) {
        renderer.render(previous, current, alpha, events);
        // A late frame may already show the next round, whose arena is empty again.
        if (current.phase !== 'round-end' && current.phase !== 'match-end') return;
        if (!events.some((event) => event.type === 'round-end')) return;
        // The drawing buffer is only readable in the task that rendered it, so copy it now.
        const image = cropArena(canvas, current.config);
        if (image) shots.push({ round: current.round, image });
      },
    },
  };
}

function cropArena(canvas: HTMLCanvasElement, { arenaWidth, arenaHeight }: MatchConfig): string | undefined {
  const viewHeight = arenaViewHeight(arenaWidth, arenaHeight, canvas.width / canvas.height);
  const scale = canvas.height / viewHeight;
  const width = Math.min(canvas.width, arenaWidth * scale * WALL_PADDING);
  const height = Math.min(canvas.height, arenaHeight * scale * WALL_PADDING);
  const shot = canvas.ownerDocument.createElement('canvas');
  shot.width = Math.round(Math.min(MAX_SHOT_WIDTH, width));
  shot.height = Math.round(shot.width * height / width);
  const context = shot.getContext('2d');
  if (!context) return undefined;
  context.drawImage(canvas, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height,
    0, 0, shot.width, shot.height);
  return shot.toDataURL('image/jpeg', 0.85);
}
