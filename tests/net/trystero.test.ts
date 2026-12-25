import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TrysteroTransport } from '../../src/net/trystero';

/**
 * Signaling model of R4-1 as observed with two browsers on the public relays
 * (2026-12-24). Every relay except these replayed a stored offer to the next
 * subscriber, and a relay's copy of a live offer could land just after connecting.
 * Trystero answers the first offer it receives and ignores others while answering,
 * for longer than the app waits for a host.
 */
const FORGETFUL_RELAYS = new Set([
  'wss://relay.ditto.pub', 'wss://relay.minibolt.info', 'wss://nostr.overmind.lol', 'wss://relay.snort.social',
]);
// Trystero's own selection for this app ID, used when no relay list is given.
const DEFAULT_APP_RELAYS = [
  'wss://relay.minibolt.info', 'wss://relay.wavlake.com', 'wss://nostr.sathoarder.com',
  'wss://relay.nostrhub.fr', 'wss://relay.ditto.pub',
];
const ANSWERING_MS = 23_333;
const DISCOVERY_MS = 500;
const SLOW_COPY_MS = 200;

const signaling = vi.hoisted(() => ({ stored: new Set<string>(), answeringUntil: 0 }));

vi.mock('trystero', () => ({
  joinRoom(config: { relayConfig?: { urls?: string[] } }, code: string) {
    const relays = config.relayConfig?.urls ?? DEFAULT_APP_RELAYS;
    // A new subscription first receives what relays kept of earlier offers to this page.
    const replayed = signaling.stored.has(code);
    if (relays.some((url) => !FORGETFUL_RELAYS.has(url))) signaling.stored.add(code);
    let left = false;
    return {
      getSelf: async () => ({ peerId: 'guest' }),
      makeAction: () => ({ onMessage() {}, send: async () => {} }),
      onPeerJoin(listener: (peer: { peerId: string }) => void) {
        setTimeout(() => {
          // A side answering an old offer ignores the live one.
          if (left || replayed || Date.now() < signaling.answeringUntil) return;
          listener({ peerId: 'host' });
          setTimeout(() => {
            if (left) signaling.answeringUntil = Date.now() + ANSWERING_MS;
          }, SLOW_COPY_MS);
        }, DISCOVERY_MS);
      },
      onPeerLeave() {},
      onError() {},
      ready: Promise.resolve(),
      leave: async () => { left = true; },
    };
  },
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  vi.stubGlobal('isSecureContext', true);
  signaling.stored.clear();
  signaling.answeringUntil = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Join, watching for the host from the start. */
async function connect(room: string) {
  const joined = vi.fn();
  const pending = TrysteroTransport.connect(room).then((transport) => {
    transport.onPeerJoin(joined);
    return transport;
  });
  await vi.advanceTimersByTimeAsync(5000);
  return { transport: await pending, joined };
}

it.each([
  ['after a long visit', 'long', 10_000],
  // A refused player leaves as soon as it connects, then presses Watch instead.
  ['right after connecting', 'brief', 0],
])('reaches the host again when the same page rejoins %s', async (_, room, stay) => {
  const joined = vi.fn();
  const first = await TrysteroTransport.connect(room);
  first.onPeerJoin(joined);
  await vi.advanceTimersByTimeAsync(DISCOVERY_MS);
  expect(joined).toHaveBeenCalledExactlyOnceWith('host');
  await vi.advanceTimersByTimeAsync(stay);
  first.close();
  for (let rejoin = 1; rejoin <= 3; rejoin += 1) {
    const next = await connect(room);
    expect(next.joined, `rejoin ${rejoin}`).toHaveBeenCalledExactlyOnceWith('host');
    next.transport.close();
  }
});
