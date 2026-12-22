import type { InputSource } from "../../core/edges";
import {
  combineInputs,
  createInputCombinerState,
  queueCameraToggle,
  type InputCombinerState,
} from "../../core/input-combiner";
import type { DriveInput, WheelConnectionStatus } from "../../types/drive";
import { GamepadInputSource } from "./gamepad";
import { KeyboardInputSource } from "./keyboard";
import { TouchInputSource } from "./touch";
import { WebHidT80Source } from "./webhid-t80";

export interface CombinedInputSourceOptions {
  readonly webhid?: InputSource;
  readonly gamepad?: InputSource;
  readonly touch?: InputSource;
  readonly keyboard?: InputSource;
}

export class CombinedInputSource implements InputSource {
  private readonly webhid: InputSource;
  private readonly gamepad: InputSource;
  private readonly touch: InputSource;
  private readonly keyboard: InputSource;
  private combinerState: InputCombinerState = createInputCombinerState();

  constructor(options: CombinedInputSourceOptions = {}) {
    this.webhid = options.webhid ?? new WebHidT80Source();
    this.gamepad = options.gamepad ?? new GamepadInputSource();
    this.touch = options.touch ?? new TouchInputSource();
    this.keyboard = options.keyboard ?? new KeyboardInputSource();
  }

  read(dtSecs: number): DriveInput {
    const webhidInput =
      this.webhid.status() === "connected-webhid"
        ? this.webhid.read(dtSecs)
        : null;
    const rawGamepadInput = this.gamepad.read(dtSecs);
    const gamepadInput =
      this.gamepad.status() === "connected-gamepad" ? rawGamepadInput : null;
    const touchInput = this.touch.read(dtSecs);
    const keyboardInput = this.keyboard.read(dtSecs);

    const combined = combineInputs(this.combinerState, {
      webhid: webhidInput,
      gamepad: gamepadInput,
      touch: touchInput,
      keyboard: keyboardInput,
    });
    this.combinerState = combined.state;
    return combined.input;
  }

  status(): WheelConnectionStatus {
    const webhidStatus = this.webhid.status();
    if (webhidStatus === "connected-webhid") {
      return "connected-webhid";
    }
    const gamepadStatus = this.gamepad.status();
    if (gamepadStatus === "connected-gamepad") {
      return "connected-gamepad";
    }
    if (webhidStatus === "unsupported" && gamepadStatus === "unsupported") {
      return "unsupported";
    }
    return "disconnected";
  }

  async connectWheel(): Promise<void> {
    await this.webhid.connectWheel?.();
  }

  triggerCameraToggle(): void {
    this.combinerState = queueCameraToggle(this.combinerState);
  }

  setTouchInput(input: DriveInput): void {
    this.touch.setTouchInput?.(input);
  }

  dispose(): void {
    this.webhid.dispose();
    this.gamepad.dispose();
    this.touch.dispose();
    this.keyboard.dispose();
    this.combinerState = createInputCombinerState();
  }
}
