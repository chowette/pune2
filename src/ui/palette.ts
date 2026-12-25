import { hueColor } from './hue';

/** Default hues and CSS colors for the six local slots, in slot order. */
export const PLAYER_HUES = [0, 180, 60, 120, 240, 300] as const;
export const PLAYER_COLORS = PLAYER_HUES.map(hueColor);

/** Online defaults extend, rather than change, the local slot palette. */
export const ONLINE_PLAYER_HUES = [...PLAYER_HUES, 30, 210] as const;
export const ONLINE_PLAYER_COLORS = ONLINE_PLAYER_HUES.map(hueColor);
