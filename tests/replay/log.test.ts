import { describe, expect, it, vi } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { createLoopbackNetwork } from '../../src/net/loopback';
import { RollbackSession } from '../../src/net/rollback-session';
import type { RollbackUpdate } from '../../src/net/rollback-types';
import { createReplayLog } from '../../src/replay/log';
import { createMatch, stepMatch } from '../../src/sim';
import * as snapshot from '../../src/sim/snapshot';
import type { TickInput } from '../../src/sim/types';
import { replay } from '../support/replay';

describe('replay log', () => {
  it('replays a corrected rollback match to the confirmed hash', async () => {
    vi.useFakeTimers();
    const network = createLoopbackNetwork({ latencyMs: 50 });
    const config = { ...createFixture().config, startMode: 'random' as const };
    const slots = [{ peerId: 'host', localSlot: 0, slot: 0 }, { peerId: 'guest', localSlot: 0, slot: 1 }];
    const host = new RollbackSession({ epoch: 1, transport: network.connect('host'), hostId: 'host',
      slots, codec: snapshot, state: createMatch(config, 7) });
    const guest = new RollbackSession({ epoch: 1, transport: network.connect('guest'), hostId: 'host',
      slots, codec: snapshot, state: createMatch(config, 7) });
    const confirmed = createMatch(config, 7);
    const log = createReplayLog(7);
    let rollbacks = 0;
    function record(update: RollbackUpdate): void {
      if (update.rollbackTick !== undefined) rollbacks++;
      for (const tick of update.confirmed) {
        stepMatch(confirmed, tick.inputs);
        log.recordConfirmed(tick);
      }
    }
    try {
      for (let tick = 0; tick < 30_000 && confirmed.phase !== 'match-end'; tick++) {
        guest.setInput(1, tick % 300 >= 20 && tick % 300 < 45 ? 2 : 0);
        record(host.step());
        guest.step();
        await vi.advanceTimersByTimeAsync(17);
        record(host.poll());
        guest.poll();
      }
      await vi.advanceTimersByTimeAsync(250);
      record(host.poll());
      const saved = JSON.parse(log.serialize(confirmed));
      expect(rollbacks).toBeGreaterThan(0);
      expect(confirmed.phase).toBe('match-end');
      expect(saved.ticks).toBe(host.state.tick);
      expect(replay(saved).at(-1)).toBe(saved.hash);
    } finally {
      host.dispose();
      guest.dispose();
      vi.useRealTimers();
    }
  }, 30_000);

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
