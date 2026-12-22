export {
  DRIVER_SEAT_OFFSET_X,
  computeCameraTarget,
  createInitialCameraState,
  headingVectors,
  stepCameraRig,
} from "./camera";
export type { CameraPose, CameraRigState, Vec3 } from "./camera";
export {
  DEFAULT_MAX_FRAME_DT_SECS,
  createDriveLoop,
  hudStateEqual,
  toHudState,
} from "./drive-loop";
export type { DriveLoop, DriveLoopOptions, HudState } from "./drive-loop";
export type {
  AppEdges,
  Clock,
  EngineAudio,
  FrameCallback,
  FrameHandle,
  FrameScheduler,
  InputSource,
  SimulationEngine,
  WorldRenderer,
} from "./edges";
export {
  IDLE_RPM,
  MAX_AUDIO_DT_SECS,
  MAX_FORWARD_SPEED_MPS,
  MAX_RPM,
  MAX_REVERSE_RPM,
  createEngineAudioState,
  stepEngineAudio,
} from "./engine-audio";
export type {
  EngineAudioParams,
  EngineAudioState,
  EngineAudioStepResult,
} from "./engine-audio";
export {
  BOUNDARY_MARGIN,
  DEFAULT_ENGINE_CONFIG,
  DEFAULT_PADDLE_CONFIG,
  DEFAULT_PHYSICS_CONFIG,
  DEFAULT_ROAD_RADIUS,
  DEFAULT_ROAD_WIDTH,
  DEFAULT_WORLD_RADIUS,
  LocalSimulationEngine,
  OBSTACLE_ARCH,
  OBSTACLE_HOUSE,
  OBSTACLE_TREE,
  computeRoadProgress,
  defaultWorldLayout,
  sanitizeDt,
  sanitizeSteering,
  wrapAngleRad,
} from "./fallback-engine";
export type { EngineConfig, PaddleConfig, PhysicsConfig } from "./fallback-engine";
export {
  DEFAULT_GAMEPAD_DEADZONE,
  GAMEPAD_CAMERA_TOGGLE_BUTTON,
  GAMEPAD_LEFT_PADDLE_BUTTON,
  GAMEPAD_RIGHT_PADDLE_BUTTON,
  GAMEPAD_STEERING_AXIS,
  mapGamepadInput,
  selectActiveGamepad,
} from "./gamepad-input";
export type { GamepadButtonLike, GamepadLike } from "./gamepad-input";
export {
  combineInputs,
  createInputCombinerState,
  queueCameraToggle,
} from "./input-combiner";
export type {
  InputCombineResult,
  InputCombinerState,
  InputSourcesSample,
} from "./input-combiner";
export {
  DEFAULT_KEYBOARD_RAMP_CONFIG,
  KEYBOARD_BRAKE_REVERSE_CODES,
  KEYBOARD_CAMERA_TOGGLE_CODES,
  KEYBOARD_GAS_CODES,
  KEYBOARD_MAX_DT_SECS,
  KEYBOARD_STEER_LEFT_CODES,
  KEYBOARD_STEER_RIGHT_CODES,
  applyKeyDown,
  applyKeyUp,
  createKeyboardState,
  isDrivingKeyCode,
  resetKeyboardState,
  stepKeyboardInput,
} from "./keyboard-input";
export type {
  KeyboardInputState,
  KeyboardRampConfig,
  KeyboardStepResult,
} from "./keyboard-input";
export {
  DEFAULT_T80_CALIBRATION_CONFIG,
  T80_CAMERA_TOGGLE_MASK,
  T80_FACE_BUTTONS_OFFSET,
  T80_LEFT_PADDLE_MASK,
  T80_MIN_REPORT_BYTES,
  T80_NOMINAL_CENTER,
  T80_PRODUCT_ID,
  T80_RAW_MAX,
  T80_RAW_MIN,
  T80_RIGHT_PADDLE_MASK,
  T80_SHOULDER_BUTTONS_OFFSET,
  T80_STEERING_16BIT_MIN_BYTES,
  T80_STEERING_LSB_OFFSET,
  T80_STEERING_MSB_OFFSET,
  T80_VENDOR_ID,
  T80_X_AXIS_OFFSET,
  createT80CalibrationState,
  decodeT80Report,
  hasValidT80Steering16,
  normalizeT80Steering,
  processT80Report,
  updateT80Calibration,
} from "./t80-hid";
export type {
  T80CalibrationConfig,
  T80CalibrationState,
  T80DecodeResult,
  T80ProcessResult,
  T80RawReport,
} from "./t80-hid";
export {
  DEFAULT_TOUCH_INPUT_CONFIG,
  TOUCH_FADE_DELAY_SECS,
  TOUCH_STEER_DEADZONE,
  TOUCH_STEER_FULL_LOCK_PX,
  TOUCH_STEER_RETURN_PER_SEC,
  applyTouchDown,
  applyTouchMove,
  applyTouchUp,
  createTouchInputState,
  mapTouchSteerOffset,
  stepTouchInput,
  toTouchDriveInput,
} from "./touch-input";
export type {
  TouchInputConfig,
  TouchInputState,
  TouchPointerRole,
  TouchStepResult,
} from "./touch-input";
export {
  decodeCameraMode,
  decodeDriveGear,
  decodeSnapshot,
  decodeWorldLayout,
} from "./wasm-codec";
