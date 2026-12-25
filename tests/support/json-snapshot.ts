import type { SnapshotCodec } from '../../src/net/protocol';
import type { SimState } from '../../src/sim/types';

/** Test-only codec until the real generic snapshot codec lands in WU4. */
export const jsonSnapshot: SnapshotCodec = {
  encode: (state) => JSON.stringify(state),
  decode: (snapshot) => JSON.parse(snapshot) as SimState,
};
