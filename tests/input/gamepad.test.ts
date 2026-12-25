import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAMEPAD_STICK_THRESHOLD, GamepadInput } from '../../src/input/gamepad';
import type { Binding, GamepadControl } from '../../src/input/types';

type FakePad = {
  index: number;
  connected: boolean;
  buttons: GamepadButton[];
  axes: number[];
};

function setButton(pad: FakePad, index: number, pressed: boolean): void {
  pad.buttons[index] = { pressed, touched: pressed, value: Number(pressed) };
}

function gamepad(index = 0): FakePad {
  const pad: FakePad = { index, connected: true, buttons: [], axes: [0, 0] };
  setButton(pad, 0, false);
  setButton(pad, 1, false);
  return pad;
}

const button = (index: number): GamepadControl => ({ kind: 'button', index });
const axis = (index: number, direction: -1 | 1): GamepadControl => ({ kind: 'axis', index, direction });

function binding(gamepadIndex: number, left = button(0), right = button(1)): Binding {
  return { kind: 'gamepad', gamepadIndex, left, right };
}

afterEach(() => vi.unstubAllGlobals());

describe('gamepad input', () => {
  it('combines standard menu controls across connected pads and respects the stick threshold', () => {
    const first = gamepad();
    const second = gamepad(2);
    const disconnected = gamepad(3);
    disconnected.connected = false;
    const getGamepads = vi.fn(() => [first, null, second, disconnected]);
    const input = new GamepadInput([], getGamepads);
    setButton(first, 12, true);
    setButton(first, 0, true);
    setButton(first, 9, true);
    setButton(second, 13, true);
    setButton(second, 14, true);
    setButton(second, 15, true);
    setButton(second, 1, true);
    expect(input.readMenu()).toEqual({
      up: true, down: true, left: true, right: true, a: true, b: true, start: true,
    });
    expect(getGamepads).toHaveBeenCalledTimes(1);
    first.buttons = [];
    second.buttons = [];
    setButton(disconnected, 0, true);
    first.axes = [-GAMEPAD_STICK_THRESHOLD, GAMEPAD_STICK_THRESHOLD];
    second.axes = [GAMEPAD_STICK_THRESHOLD, -GAMEPAD_STICK_THRESHOLD];
    expect(Object.values(input.readMenu()).some(Boolean)).toBe(false);
    first.axes = [-0.51, 0.51];
    second.axes = [0.51, -0.51];
    expect(input.readMenu()).toEqual({
      up: true, down: true, left: true, right: true, a: false, b: false, start: false,
    });
    input.dispose();
    expect(Object.values(input.readMenu()).some(Boolean)).toBe(false);
    expect(getGamepads).toHaveBeenCalledTimes(3);
  });

  it('polls button states once per read and maps them independently in slot order', () => {
    const first = gamepad();
    const third = gamepad(2);
    const getGamepads = vi.fn(() => [first, null, third]);
    const input = new GamepadInput([
      binding(2),
      { kind: 'key', left: 'KeyA', right: 'KeyD' },
      binding(0),
      { kind: 'phone' },
    ], getGamepads);

    setButton(third, 0, true);
    setButton(third, 1, true);
    setButton(first, 1, true);
    expect(input.read()).toEqual([3, 0, 2, 0]);
    expect(getGamepads).toHaveBeenCalledTimes(1);

    setButton(third, 0, false);
    setButton(first, 1, false);
    expect(input.read()).toEqual([2, 0, 0, 0]);
  });

  it('reads both directions of any axis only past the stick threshold', () => {
    const pad = gamepad();
    const input = new GamepadInput([
      binding(0, axis(1, -1), axis(1, 1)),
      binding(0, axis(0, -1), axis(4, 1)),
    ], () => [pad]);

    pad.axes = [-GAMEPAD_STICK_THRESHOLD / 2, GAMEPAD_STICK_THRESHOLD];
    expect(input.read()).toEqual([0, 0]);
    pad.axes[1] = -GAMEPAD_STICK_THRESHOLD;
    expect(input.read()).toEqual([0, 0]);
    pad.axes = [-1, 1];
    expect(input.read()).toEqual([2, 1]);
    pad.axes = [0, -1];
    expect(input.read()).toEqual([1, 0]);
  });

  it('drops held inputs when a pad disconnects, is null, or is missing', () => {
    const pad = gamepad();
    let pads: (FakePad | null)[] = [pad];
    const input = new GamepadInput([binding(0, button(0), axis(1, 1))], () => pads);
    setButton(pad, 0, true);
    pad.axes[1] = 1;
    expect(input.read()).toEqual([3]);

    pad.connected = false;
    expect(input.read()).toEqual([0]);
    pads = [null];
    expect(input.read()).toEqual([0]);
    pads = [];
    expect(input.read()).toEqual([0]);
  });

  it('defaults to the navigator method with its receiver and handles an unavailable API', () => {
    const pad = gamepad();
    setButton(pad, 0, true);
    const navigator = { getGamepads: vi.fn(() => [pad]) };
    vi.stubGlobal('navigator', navigator);
    const input = new GamepadInput([binding(0)]);
    expect(input.read()).toEqual([1]);
    expect(navigator.getGamepads.mock.contexts).toEqual([navigator]);

    vi.stubGlobal('navigator', undefined);
    expect(input.read()).toEqual([0]);
    expect(input.captureNextControl()()).toBeUndefined();
  });

  it('captures a newly pressed button only once and includes the pad index', () => {
    const pad = gamepad(2);
    const input = new GamepadInput([], () => [null, null, pad]);
    setButton(pad, 1, true);
    const poll = input.captureNextControl();
    expect(poll()).toBeUndefined();

    setButton(pad, 1, false);
    expect(poll()).toBeUndefined();
    setButton(pad, 1, true);
    expect(poll()).toEqual({ gamepadIndex: 2, control: button(1) });
    setButton(pad, 0, true);
    expect(poll()).toBeUndefined();
  });

  it('ignores disconnected pads and captures a new stick direction past the threshold', () => {
    const pad = gamepad();
    const disconnected = gamepad(1);
    const input = new GamepadInput([], () => [pad, disconnected]);
    disconnected.connected = false;
    pad.axes[1] = 1;
    const poll = input.captureNextControl();

    setButton(disconnected, 0, true);
    pad.axes[0] = GAMEPAD_STICK_THRESHOLD;
    expect(poll()).toBeUndefined();
    pad.axes[1] = -1;
    expect(poll()).toEqual({ gamepadIndex: 0, control: axis(1, -1) });
  });

  it('can capture the first press that exposes a newly visible pad', () => {
    let pads: (FakePad | null)[] = [null];
    const input = new GamepadInput([], () => pads);
    const poll = input.captureNextControl();
    expect(poll()).toBeUndefined();

    const pad = gamepad();
    setButton(pad, 0, true);
    pads = [pad];
    expect(poll()).toEqual({ gamepadIndex: 0, control: button(0) });
  });

  it('stops polling reads and pending captures after disposal', () => {
    const pad = gamepad();
    const getGamepads = vi.fn(() => [pad]);
    const input = new GamepadInput([binding(0)], getGamepads);
    const poll = input.captureNextControl();
    input.dispose();

    setButton(pad, 0, true);
    expect(input.read()).toEqual([0]);
    expect(poll()).toBeUndefined();
    expect(getGamepads).toHaveBeenCalledTimes(1);
  });
});
