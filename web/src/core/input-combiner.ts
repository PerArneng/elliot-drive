import type { DriveInput } from "../types/drive";

export interface InputSourcesSample {
  readonly webhid?: DriveInput | null;
  readonly gamepad?: DriveInput | null;
  readonly touch?: DriveInput | null;
  readonly keyboard?: DriveInput | null;
}

export interface InputCombinerState {
  readonly prevCameraPressed: boolean;
  readonly pendingCameraToggle: boolean;
}

export interface InputCombineResult {
  readonly state: InputCombinerState;
  readonly input: DriveInput;
}

function sanitizeSteering(value: number): number {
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

function pickSteering(sources: InputSourcesSample): number {
  const ordered = [
    sources.webhid,
    sources.gamepad,
    sources.touch,
    sources.keyboard,
  ];
  for (const source of ordered) {
    if (source === null || source === undefined) {
      continue;
    }
    const steering = sanitizeSteering(source.steering);
    if (steering !== 0) {
      return steering;
    }
  }
  return 0;
}

export function createInputCombinerState(): InputCombinerState {
  return {
    prevCameraPressed: false,
    pendingCameraToggle: false,
  };
}

export function queueCameraToggle(
  state: InputCombinerState,
): InputCombinerState {
  if (state.pendingCameraToggle) {
    return state;
  }
  return {
    prevCameraPressed: state.prevCameraPressed,
    pendingCameraToggle: true,
  };
}

/**
 * Combines WebHID > Gamepad > Touch > Keyboard steering, OR-combines digital paddles and horn,
 * and emits a single rising-edge `cameraToggle` pulse per press or programmatic trigger.
 */
export function combineInputs(
  state: InputCombinerState,
  sources: InputSourcesSample,
): InputCombineResult {
  const steering = pickSteering(sources);
  const gas =
    Boolean(sources.webhid?.gas) ||
    Boolean(sources.gamepad?.gas) ||
    Boolean(sources.touch?.gas) ||
    Boolean(sources.keyboard?.gas);
  const brakeReverse =
    Boolean(sources.webhid?.brakeReverse) ||
    Boolean(sources.gamepad?.brakeReverse) ||
    Boolean(sources.touch?.brakeReverse) ||
    Boolean(sources.keyboard?.brakeReverse);

  const cameraPressed =
    Boolean(sources.webhid?.cameraToggle) ||
    Boolean(sources.gamepad?.cameraToggle) ||
    Boolean(sources.touch?.cameraToggle) ||
    Boolean(sources.keyboard?.cameraToggle);

  const cameraToggle =
    (cameraPressed && !state.prevCameraPressed) || state.pendingCameraToggle;

  const horn =
    Boolean(sources.webhid?.horn) ||
    Boolean(sources.gamepad?.horn) ||
    Boolean(sources.touch?.horn) ||
    Boolean(sources.keyboard?.horn);

  return {
    state: {
      prevCameraPressed: cameraPressed,
      pendingCameraToggle: false,
    },
    input: {
      steering,
      gas,
      brakeReverse,
      cameraToggle,
      horn,
    },
  };
}
