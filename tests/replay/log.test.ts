import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { createReplayLog } from '../../src/replay/log';
import { createMatch, stepMatch } from '../../src/sim';
import type { TickInput } from '../../src/sim/types';
import { replay } from '../support/replay';

describe('replay log', () => {
  it('serializes a match that replays to the same state, with its deaths', () => {
    const state = createMatch(createFixture().config, 7);
    const log = createReplayLog(7);
    let died = false;
    for (let tick = 0; tick < 3000 && !died; tick += 1) {
      const inputs = state.config.slots.map((_, slot) => ((tick >> (4 + slot)) & 3) as TickInput);
      const events = stepMatch(state, inputs);
      log.record(state, events);
      died = events.some((event) => event.type === 'death');
    }

    const saved = JSON.parse(log.serialize(state));
    expect(saved.deaths[0]).toMatchObject({ type: 'death', round: 1, tick: state.tick });
    expect(replay(saved).at(-1)).toBe(saved.hash);
  });
});
