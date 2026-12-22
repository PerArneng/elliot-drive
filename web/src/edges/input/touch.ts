import type { InputSource } from "../../core/edges";
import {
  NEUTRAL_DRIVE_INPUT,
  type DriveInput,
  type WheelConnectionStatus,
} from "../../types/drive";

function clampSteering(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  if (value < -1) {
    return -1;
  }
  if (value > 1) {
    return 1;
  }
  return value;
}

export class TouchInputSource implements InputSource {
  private current: DriveInput = NEUTRAL_DRIVE_INPUT;

  read(): DriveInput {
    return this.current;
  }

  status(): WheelConnectionStatus {
    return "unsupported";
  }

  setTouchInput(input: DriveInput): void {
    this.current = {
      steering: clampSteering(input.steering),
      gas: Boolean(input.gas),
      brakeReverse: Boolean(input.brakeReverse),
      cameraToggle: Boolean(input.cameraToggle),
      horn: Boolean(input.horn),
    };
  }

  dispose(): void {
    this.current = NEUTRAL_DRIVE_INPUT;
  }
}
