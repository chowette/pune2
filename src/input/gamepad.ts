import { INPUT_LEFT, INPUT_RIGHT } from './types';
import type { Binding, GamepadControl, InputSource, MatchInputs, TickInput } from './types';

// Placeholder until the stick dead zone is tuned in playtests.
export const GAMEPAD_STICK_THRESHOLD = 0.5;

type GamepadState = Pick<Gamepad, 'index' | 'connected' | 'buttons' | 'axes'>;
type GetGamepads = () => readonly (GamepadState | null)[];

export type MenuAction = 'up' | 'down' | 'left' | 'right' | 'a' | 'b' | 'start';
export type MenuReading = Record<MenuAction, boolean>;

export interface CapturedGamepadControl {
  readonly gamepadIndex: number;
  readonly control: GamepadControl;
}

function getBrowserGamepads(): ReturnType<GetGamepads> {
  return globalThis.navigator?.getGamepads?.() ?? [];
}

function stickDirection(value = 0): -1 | 0 | 1 {
  if (value < -GAMEPAD_STICK_THRESHOLD) return -1;
  return value > GAMEPAD_STICK_THRESHOLD ? 1 : 0;
}

function controlHeld(pad: GamepadState, control: GamepadControl): boolean {
  return control.kind === 'button'
    ? pad.buttons[control.index]?.pressed === true
    : stickDirection(pad.axes[control.index]) === control.direction;
}

function activeControls(pads: ReturnType<GetGamepads>): Map<string, CapturedGamepadControl> {
  const controls = new Map<string, CapturedGamepadControl>();
  for (const pad of pads) {
    if (!pad?.connected) continue;
    const gamepadIndex = pad.index;
    pad.buttons.forEach((button, index) => {
      if (button.pressed) {
        controls.set(`${gamepadIndex}:button:${index}`, {
          gamepadIndex, control: { kind: 'button', index },
        });
      }
    });
    pad.axes.forEach((value, index) => {
      const direction = stickDirection(value);
      if (direction !== 0) {
        controls.set(`${gamepadIndex}:axis:${index}:${direction}`, {
          gamepadIndex, control: { kind: 'axis', index, direction },
        });
      }
    });
  }
  return controls;
}

/** Polls gamepad bindings in slot order; other binding kinds read as neutral. */
export class GamepadInput implements InputSource {
  private disposed = false;

  constructor(
    private readonly bindings: readonly Binding[],
    private readonly getGamepads: GetGamepads = getBrowserGamepads,
  ) {}

  read(): MatchInputs {
    const pads = this.disposed ? [] : this.getGamepads();
    return this.bindings.map((binding): TickInput => {
      if (binding.kind !== 'gamepad') return 0;
      const pad = pads[binding.gamepadIndex];
      if (!pad?.connected) return 0;
      const left = controlHeld(pad, binding.left) ? INPUT_LEFT : 0;
      const right = controlHeld(pad, binding.right) ? INPUT_RIGHT : 0;
      return (left | right) as TickInput;
    });
  }

  /** Combine the standard menu controls across every connected pad. */
  readMenu(): MenuReading {
    const reading: MenuReading = {
      up: false, down: false, left: false, right: false, a: false, b: false, start: false,
    };
    for (const pad of this.disposed ? [] : this.getGamepads()) {
      if (!pad?.connected) continue;
      const horizontal = stickDirection(pad.axes[0]);
      const vertical = stickDirection(pad.axes[1]);
      reading.up ||= pad.buttons[12]?.pressed === true || vertical === -1;
      reading.down ||= pad.buttons[13]?.pressed === true || vertical === 1;
      reading.left ||= pad.buttons[14]?.pressed === true || horizontal === -1;
      reading.right ||= pad.buttons[15]?.pressed === true || horizontal === 1;
      reading.a ||= pad.buttons[0]?.pressed === true;
      reading.b ||= pad.buttons[1]?.pressed === true;
      reading.start ||= pad.buttons[9]?.pressed === true;
    }
    return reading;
  }

  /**
   * Starts a one-shot capture, ignoring controls already held until released.
   * The UI polls the returned function until it finds a control, and cancels
   * by dropping the function. No timer or event listener is installed.
   */
  captureNextControl(): () => CapturedGamepadControl | undefined {
    let previous = activeControls(this.disposed ? [] : this.getGamepads());
    let complete = false;
    return () => {
      if (this.disposed || complete) return undefined;
      const current = activeControls(this.getGamepads());
      for (const [key, captured] of current) {
        if (!previous.has(key)) {
          complete = true;
          return captured;
        }
      }
      previous = current;
      return undefined;
    };
  }

  dispose(): void {
    this.disposed = true;
  }
}
