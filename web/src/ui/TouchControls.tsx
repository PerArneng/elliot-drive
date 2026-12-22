import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  applyTouchDown,
  applyTouchMove,
  applyTouchUp,
  createTouchInputState,
  stepTouchInput,
  toTouchDriveInput,
  type FrameHandle,
  type TouchInputState,
  type TouchPointerRole,
} from "../core";
import { NEUTRAL_DRIVE_INPUT, type DriveInput } from "../types/drive";
import { useEdges } from "./EdgesContext";

export interface TouchControlsProps {
  readonly onInputChange: (input: DriveInput) => void;
  readonly onVisibilityChange?: (visible: boolean) => void;
}

interface TouchVisualState {
  readonly visible: boolean;
  readonly steering: number;
  readonly gas: boolean;
  readonly brakeReverse: boolean;
  readonly horn: boolean;
}

const INITIAL_VISUAL_STATE: TouchVisualState = {
  visible: false,
  steering: 0,
  gas: false,
  brakeReverse: false,
  horn: false,
};

function toVisualState(state: TouchInputState, input: DriveInput): TouchVisualState {
  return {
    visible: state.visible,
    steering: input.steering,
    gas: input.gas,
    brakeReverse: input.brakeReverse,
    horn: Boolean(input.horn),
  };
}

function visualStatesEqual(a: TouchVisualState, b: TouchVisualState): boolean {
  return (
    a.visible === b.visible &&
    Math.abs(a.steering - b.steering) < 0.0005 &&
    a.gas === b.gas &&
    a.brakeReverse === b.brakeReverse &&
    a.horn === b.horn
  );
}

function capturePointerSafely(
  target: Element,
  pointerId: number,
): void {
  if (typeof target.setPointerCapture === "function") {
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic or already-released pointer captures.
    }
  }
}

export function TouchControls({
  onInputChange,
  onVisibilityChange,
}: TouchControlsProps) {
  const { clock, scheduler } = useEdges();
  const stateRef = useRef<TouchInputState>(createTouchInputState());
  const visualRef = useRef<TouchVisualState>(INITIAL_VISUAL_STATE);
  const frameHandleRef = useRef<FrameHandle | null>(null);
  const lastMsRef = useRef<number | null>(null);
  const onInputChangeRef = useRef(onInputChange);
  const onVisibilityChangeRef = useRef(onVisibilityChange);

  const [visual, setVisual] = useState<TouchVisualState>(INITIAL_VISUAL_STATE);

  useEffect(() => {
    onInputChangeRef.current = onInputChange;
  }, [onInputChange]);

  useEffect(() => {
    onVisibilityChangeRef.current = onVisibilityChange;
  }, [onVisibilityChange]);

  const stopLoop = useCallback(() => {
    if (frameHandleRef.current !== null) {
      scheduler.cancelFrame(frameHandleRef.current);
      frameHandleRef.current = null;
    }
    lastMsRef.current = null;
  }, [scheduler]);

  const syncState = useCallback((nextState: TouchInputState) => {
    const prevVisible = stateRef.current.visible;
    stateRef.current = nextState;

    const input = toTouchDriveInput(nextState);
    onInputChangeRef.current(input);

    if (prevVisible !== nextState.visible) {
      onVisibilityChangeRef.current?.(nextState.visible);
    }

    const nextVisual = toVisualState(nextState, input);
    if (!visualStatesEqual(visualRef.current, nextVisual)) {
      visualRef.current = nextVisual;
      setVisual(nextVisual);
    }
  }, []);

  const ensureLoopRunning = useCallback(() => {
    if (frameHandleRef.current !== null) {
      return;
    }
    lastMsRef.current = clock.nowMs();

    const tick = () => {
      frameHandleRef.current = null;
      const nowMs = clock.nowMs();
      const dtSecs =
        lastMsRef.current === null
          ? 0
          : Math.max(0, (nowMs - lastMsRef.current) / 1000);
      lastMsRef.current = nowMs;

      const prevState = stateRef.current;
      const stepped = stepTouchInput(prevState, dtSecs);
      stateRef.current = stepped.state;

      const nextVisual = toVisualState(stepped.state, stepped.input);
      if (
        prevState.steering !== stepped.state.steering ||
        prevState.visible !== stepped.state.visible
      ) {
        onInputChangeRef.current(stepped.input);
      }
      if (prevState.visible !== stepped.state.visible) {
        onVisibilityChangeRef.current?.(stepped.state.visible);
      }
      if (!visualStatesEqual(visualRef.current, nextVisual)) {
        visualRef.current = nextVisual;
        setVisual(nextVisual);
      }

      if (
        stepped.state.visible ||
        stepped.state.activePointers.size > 0 ||
        stepped.state.steering !== 0
      ) {
        frameHandleRef.current = scheduler.requestFrame(tick);
      } else {
        lastMsRef.current = null;
      }
    };

    frameHandleRef.current = scheduler.requestFrame(tick);
  }, [clock, scheduler]);

  useEffect(() => {
    return () => {
      stopLoop();
      stateRef.current = createTouchInputState();
      onInputChangeRef.current(NEUTRAL_DRIVE_INPUT);
      onVisibilityChangeRef.current?.(false);
    };
  }, [stopLoop]);

  const handleTouchDown = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      role: TouchPointerRole,
      stopPropagation = false,
    ) => {
      if (event.pointerType !== "touch") {
        return;
      }
      if (stopPropagation) {
        event.stopPropagation();
      }
      event.preventDefault();
      capturePointerSafely(event.currentTarget, event.pointerId);
      const nextState = applyTouchDown(
        stateRef.current,
        event.pointerId,
        role,
        event.clientX,
      );
      syncState(nextState);
      ensureLoopRunning();
    },
    [ensureLoopRunning, syncState],
  );

  const handleSteerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "touch") {
        return;
      }
      if (!stateRef.current.activePointers.has(event.pointerId)) {
        return;
      }
      event.preventDefault();
      const nextState = applyTouchMove(
        stateRef.current,
        event.pointerId,
        event.clientX,
      );
      syncState(nextState);
      ensureLoopRunning();
    },
    [ensureLoopRunning, syncState],
  );

  const handlePointerRelease = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType !== "touch") {
        return;
      }
      const nextState = applyTouchUp(stateRef.current, event.pointerId);
      if (nextState === stateRef.current) {
        return;
      }
      syncState(nextState);
      ensureLoopRunning();
    },
    [ensureLoopRunning, syncState],
  );

  const wheelAngleDeg = (visual.steering * 110).toFixed(1);
  const isSteering = Math.abs(visual.steering) > 0.01;

  return (
    <div
      className="touch-overlay"
      data-testid="touch-controls"
      data-visible={visual.visible ? "true" : "false"}
    >
      <div
        className="touch-zone touch-zone-left"
        data-testid="touch-zone-left"
        aria-label="Touch steering zone"
        onPointerDown={(event) => handleTouchDown(event, "steer")}
        onPointerMove={handleSteerMove}
        onPointerUp={handlePointerRelease}
        onPointerCancel={handlePointerRelease}
        onLostPointerCapture={handlePointerRelease}
      >
        <div
          className={`touch-control-visual touch-wheel-shell${isSteering ? " is-active" : ""}`}
          data-visible={visual.visible ? "true" : "false"}
          data-testid="touch-wheel"
          style={{ transform: `rotate(${wheelAngleDeg}deg)` }}
          aria-hidden="true"
        >
          <svg
            className="touch-wheel-svg"
            viewBox="0 0 128 128"
            fill="none"
          >
            <circle
              cx="64"
              cy="64"
              r="54"
              stroke="rgba(255, 255, 255, 0.88)"
              strokeWidth="10"
            />
            <circle
              cx="64"
              cy="64"
              r="49"
              stroke="rgba(255, 255, 255, 0.25)"
              strokeWidth="1.5"
            />
            <path
              d="M52 11.2A54 54 0 0 1 76 11.2"
              stroke="rgba(251, 191, 36, 0.95)"
              strokeWidth="10"
              strokeLinecap="butt"
            />
            <path
              d="M15 58L48 62M113 58L80 62M64 113L64 80"
              stroke="rgba(255, 255, 255, 0.78)"
              strokeWidth="8"
              strokeLinecap="round"
            />
            <circle
              cx="64"
              cy="64"
              r="18"
              fill="rgba(15, 23, 42, 0.45)"
              stroke="rgba(255, 255, 255, 0.75)"
              strokeWidth="3"
            />
            <circle
              cx="64"
              cy="64"
              r="5"
              fill="rgba(255, 255, 255, 0.85)"
            />
          </svg>
        </div>
      </div>

      <div
        className="touch-zone touch-zone-right"
        data-testid="touch-zone-right"
        aria-label="Touch pedals zone"
        onPointerDown={(event) => handleTouchDown(event, "zone")}
        onPointerUp={handlePointerRelease}
        onPointerCancel={handlePointerRelease}
        onLostPointerCapture={handlePointerRelease}
      >
        <div
          className="touch-control-visual touch-right-cluster"
          data-visible={visual.visible ? "true" : "false"}
        >
          <button
            type="button"
            className={`touch-glass-button touch-horn-button${visual.horn ? " is-pressed" : ""}`}
            data-testid="touch-button-horn"
            aria-label="Horn"
            aria-pressed={visual.horn}
            tabIndex={-1}
            onPointerDown={(event) => handleTouchDown(event, "horn", true)}
            onPointerUp={handlePointerRelease}
            onPointerCancel={handlePointerRelease}
            onLostPointerCapture={handlePointerRelease}
          >
            <svg
              className="touch-horn-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {/* Classic car horn: squeeze bulb + brass tube + flared bell */}
              <ellipse cx="4.5" cy="13" rx="2.7" ry="2.2" fill="currentColor" fillOpacity="0.22" />
              <path d="M7.2 13h3.2c2.8 0 5.6-1.4 8.6-4.2v8.4c-3-2.8-5.8-4.2-8.6-4.2" />
              <ellipse cx="19.3" cy="13" rx="1.2" ry="4.2" />
              <path d="M9.4 13c0 2.3 1.4 3.6 3.1 3.6 1.2 0 2.1-.6 2.5-1.5" />
            </svg>
          </button>

          <div className="touch-pedals-row">
            <button
              type="button"
              className={`touch-glass-button touch-pedal touch-pedal-brake${visual.brakeReverse ? " is-pressed" : ""}`}
              data-testid="touch-pedal-brake"
              aria-label="Brake and reverse"
              aria-pressed={visual.brakeReverse}
              tabIndex={-1}
              onPointerDown={(event) =>
                handleTouchDown(event, "brakeReverse", true)
              }
              onPointerUp={handlePointerRelease}
              onPointerCancel={handlePointerRelease}
              onLostPointerCapture={handlePointerRelease}
            >
              <span className="touch-pedal-treads" aria-hidden="true" />
              <span className="touch-pedal-label">Brake</span>
            </button>

            <button
              type="button"
              className={`touch-glass-button touch-pedal touch-pedal-gas${visual.gas ? " is-pressed" : ""}`}
              data-testid="touch-pedal-gas"
              aria-label="Gas"
              aria-pressed={visual.gas}
              tabIndex={-1}
              onPointerDown={(event) => handleTouchDown(event, "gas", true)}
              onPointerUp={handlePointerRelease}
              onPointerCancel={handlePointerRelease}
              onLostPointerCapture={handlePointerRelease}
            >
              <span className="touch-pedal-treads" aria-hidden="true" />
              <span className="touch-pedal-label">Gas</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
