import type { MatchConfig, Surface, Vec3 } from '../types';
import { FlatWalls } from './flat-walls';
import { FlatWrap } from './flat-wrap';

export function createSurface(config: MatchConfig): Surface<Vec3> {
  switch (config.arenaMode) {
    case 'walls': return new FlatWalls(config.arenaWidth, config.arenaHeight);
    case 'wrap-around': return new FlatWrap(config.arenaWidth, config.arenaHeight);
    default: throw new Error(`Unsupported arena mode: ${config.arenaMode}`);
  }
}
