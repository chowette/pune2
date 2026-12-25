/** View size relative to the arena, leaving a margin around it. */
const ARENA_VIEW_MARGIN = 1.08;

/**
 * World height visible in a view of the given width/height ratio, centred on the arena.
 * Free of Three.js so that DOM code can line up with what is rendered.
 */
export function arenaViewHeight(arenaWidth: number, arenaHeight: number, aspect: number): number {
  return Math.max(arenaHeight, arenaWidth / aspect) * ARENA_VIEW_MARGIN;
}
