import type { InputSource } from "../../core/edges";
import {
  DEFAULT_GAMEPAD_DEADZONE,
  mapGamepadInput,
  selectActiveGamepad,
  type GamepadLike,
} from "../../core/gamepad-input";
import {
  NEUTRAL_DRIVE_INPUT,
  type DriveInput,
  type WheelConnectionStatus,
} from "../../types/drive";

export type GamepadPoller = () => readonly (GamepadLike | null | undefined)[] | null;

function createBrowserGamepadPoller(): GamepadPoller | null {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.getGamepads !== "function"
  ) {
    return null;
  }
  return () => navigator.getGamepads();
}

export interface GamepadInputSourceOptions {
  readonly getGamepads?: GamepadPoller | null;
  readonly deadzone?: number;
}

export class GamepadInputSource implements InputSource {
  private readonly getGamepads: GamepadPoller | null;
  private readonly deadzone: number;
  private connected = false;
  private disposed = false;

  constructor(options: GamepadInputSourceOptions = {}) {
    this.getGamepads =
      options.getGamepads === undefined
        ? createBrowserGamepadPoller()
        : options.getGamepads;
    this.deadzone = options.deadzone ?? DEFAULT_GAMEPAD_DEADZONE;
  }

  read(_dtSecs: number): DriveInput {
    void _dtSecs;
    const active = this.pollActiveGamepad();
    if (active === null) {
      return NEUTRAL_DRIVE_INPUT;
    }
    return mapGamepadInput(active, this.deadzone);
  }

  status(): WheelConnectionStatus {
    if (this.getGamepads === null) {
      return "unsupported";
    }
    this.pollActiveGamepad();
    return this.connected ? "connected-gamepad" : "disconnected";
  }

  dispose(): void {
    this.disposed = true;
    this.connected = false;
  }

  private pollActiveGamepad(): GamepadLike | null {
    if (this.disposed || this.getGamepads === null) {
      this.connected = false;
      return null;
    }
    let gamepads: readonly (GamepadLike | null | undefined)[] | null;
    try {
      gamepads = this.getGamepads();
    } catch {
      this.connected = false;
      return null;
    }
    if (gamepads === null) {
      this.connected = false;
      return null;
    }
    const active = selectActiveGamepad(gamepads);
    this.connected = active !== null;
    return active;
  }
}
