import { INPUT_LEFT, INPUT_RIGHT } from './types';
import type { Binding, InputSource, MatchInputs, TickInput } from './types';

/**
 * Reads keyboard bindings in slot order. Pass window in a browser; injecting
 * the event target also permits use without a DOM in tests.
 */
export class KeyboardInput implements InputSource {
  private readonly held = new Set<string>();

  private readonly onKeyDown = (event: Event): void => {
    this.held.add((event as KeyboardEvent).code);
  };

  private readonly onKeyUp = (event: Event): void => {
    this.held.delete((event as KeyboardEvent).code);
  };

  private readonly onBlur = (): void => {
    this.held.clear();
  };

  constructor(
    private readonly source: EventTarget,
    private readonly bindings: readonly Binding[],
  ) {
    source.addEventListener('keydown', this.onKeyDown);
    source.addEventListener('keyup', this.onKeyUp);
    source.addEventListener('blur', this.onBlur);
  }

  read(): MatchInputs {
    return this.bindings.map((binding): TickInput => {
      if (binding.kind !== 'key') return 0;
      const left = this.held.has(binding.left) ? INPUT_LEFT : 0;
      const right = this.held.has(binding.right) ? INPUT_RIGHT : 0;
      return (left | right) as TickInput;
    });
  }

  dispose(): void {
    this.source.removeEventListener('keydown', this.onKeyDown);
    this.source.removeEventListener('keyup', this.onKeyUp);
    this.source.removeEventListener('blur', this.onBlur);
    this.held.clear();
  }
}
