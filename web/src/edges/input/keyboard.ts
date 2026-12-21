import type { InputSource } from "../../core/edges";
import {
  DEFAULT_KEYBOARD_RAMP_CONFIG,
  applyKeyDown,
  applyKeyUp,
  createKeyboardState,
  isCameraToggleKeyCode,
  isDrivingKeyCode,
  resetKeyboardState,
  stepKeyboardInput,
  type KeyboardInputState,
  type KeyboardRampConfig,
} from "../../core/keyboard-input";
import {
  NEUTRAL_DRIVE_INPUT,
  type DriveInput,
  type WheelConnectionStatus,
} from "../../types/drive";

export interface KeyboardEventLike {
  readonly code: string;
  readonly repeat?: boolean;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  preventDefault?(): void;
}

export interface KeyboardEventTargetLike {
  addEventListener(type: "keydown", listener: (event: KeyboardEventLike) => void): void;
  addEventListener(type: "keyup", listener: (event: KeyboardEventLike) => void): void;
  addEventListener(type: "blur", listener: () => void): void;
  removeEventListener(
    type: "keydown",
    listener: (event: KeyboardEventLike) => void,
  ): void;
  removeEventListener(
    type: "keyup",
    listener: (event: KeyboardEventLike) => void,
  ): void;
  removeEventListener(type: "blur", listener: () => void): void;
}

function getDefaultTarget(): KeyboardEventTargetLike | null {
  if (typeof window === "undefined") {
    return null;
  }
  return window as unknown as KeyboardEventTargetLike;
}

export interface KeyboardInputSourceOptions {
  readonly target?: KeyboardEventTargetLike | null;
  readonly rampConfig?: KeyboardRampConfig;
}

export class KeyboardInputSource implements InputSource {
  private readonly target: KeyboardEventTargetLike | null;
  private readonly rampConfig: KeyboardRampConfig;
  private state: KeyboardInputState = createKeyboardState();
  private disposed = false;

  private readonly handleKeyDown = (event: KeyboardEventLike): void => {
    if (this.disposed) {
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (!isDrivingKeyCode(event.code)) {
      return;
    }
    event.preventDefault?.();
    if (event.repeat && isCameraToggleKeyCode(event.code)) {
      return;
    }
    this.state = applyKeyDown(this.state, event.code);
  };

  private readonly handleKeyUp = (event: KeyboardEventLike): void => {
    if (this.disposed) {
      return;
    }
    this.state = applyKeyUp(this.state, event.code);
  };

  private readonly handleBlur = (): void => {
    this.state = resetKeyboardState();
  };

  constructor(options: KeyboardInputSourceOptions = {}) {
    this.target =
      options.target === undefined ? getDefaultTarget() : options.target;
    this.rampConfig = options.rampConfig ?? DEFAULT_KEYBOARD_RAMP_CONFIG;

    if (this.target !== null) {
      this.target.addEventListener("keydown", this.handleKeyDown);
      this.target.addEventListener("keyup", this.handleKeyUp);
      this.target.addEventListener("blur", this.handleBlur);
    }
  }

  read(dtSecs: number): DriveInput {
    if (this.disposed) {
      return NEUTRAL_DRIVE_INPUT;
    }
    const stepped = stepKeyboardInput(this.state, dtSecs, this.rampConfig);
    this.state = stepped.state;
    return stepped.input;
  }

  status(): WheelConnectionStatus {
    return "disconnected";
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.target !== null) {
      this.target.removeEventListener("keydown", this.handleKeyDown);
      this.target.removeEventListener("keyup", this.handleKeyUp);
      this.target.removeEventListener("blur", this.handleBlur);
    }
    this.state = resetKeyboardState();
  }
}
