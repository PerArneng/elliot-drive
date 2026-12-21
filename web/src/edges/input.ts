import type { InputSource } from "../core";
import {
  NEUTRAL_DRIVE_INPUT,
  type DriveInput,
  type WheelConnectionStatus,
} from "../types/drive";

export class StubInputSource implements InputSource {
  read(): DriveInput {
    return NEUTRAL_DRIVE_INPUT;
  }

  status(): WheelConnectionStatus {
    return "disconnected";
  }

  dispose(): void {
    // Nothing to release in the bootstrap stub.
  }
}
