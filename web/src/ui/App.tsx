import { useCallback, useEffect, useRef, useState } from "react";
import { createDriveLoop, toHudState, type HudState } from "../core";
import {
  INITIAL_DRIVE_SNAPSHOT,
  type DriveGear,
  type DriveInput,
} from "../types/drive";
import { useEdges } from "./EdgesContext";
import { TouchControls } from "./TouchControls";
import "./styles.css";

function gearLabel(gear: DriveGear): string {
  switch (gear) {
    case "drive":
      return "D";
    case "reverse":
      return "R";
    case "stopped":
      return "P";
  }
}

export function App() {
  const { engine, input, renderer, clock, scheduler, audio } = useEdges();
  const viewportRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [hud, setHud] = useState<HudState>(() =>
    toHudState(INITIAL_DRIVE_SNAPSHOT, input.status()),
  );
  const [connecting, setConnecting] = useState(false);
  const [muted, setMuted] = useState(() => audio?.isMuted() ?? false);
  const [touchVisible, setTouchVisible] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(() =>
    typeof document !== "undefined" ? document.fullscreenElement !== null : false,
  );
  const canFullscreen =
    typeof document !== "undefined" &&
    typeof document.documentElement?.requestFullscreen === "function";

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const handleFullscreenChange = (): void => {
      setIsFullscreen(document.fullscreenElement !== null);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }

    renderer.mount(canvas);
    renderer.setWorld(engine.worldLayout());
    renderer.resize(window.innerWidth, window.innerHeight);

    const loop = createDriveLoop({
      engine,
      input,
      renderer,
      clock,
      scheduler,
      audio,
      onHudUpdate: (nextHud) => setHud(nextHud),
    });
    loop.start();

    const handleWindowResize = () => {
      const target = viewportRef.current;
      const width = target?.clientWidth || window.innerWidth;
      const height = target?.clientHeight || window.innerHeight;
      renderer.resize(width, height);
    };
    window.addEventListener("resize", handleWindowResize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && viewportRef.current !== null) {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (entry) {
          renderer.resize(entry.contentRect.width, entry.contentRect.height);
        }
      });
      resizeObserver.observe(viewportRef.current);
    }

    return () => {
      loop.stop();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", handleWindowResize);
      renderer.dispose();
    };
  }, [audio, clock, engine, input, renderer, scheduler]);

  const handleCameraToggle = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.currentTarget.blur();
      audio?.unlock();
      input.triggerCameraToggle?.();
    },
    [audio, input],
  );

  const handleTouchInput = useCallback(
    (nextInput: DriveInput) => {
      input.setTouchInput?.(nextInput);
    },
    [input],
  );

  const handleToggleMute = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.currentTarget.blur();
      const nextMuted = !muted;
      audio?.unlock();
      audio?.setMuted(nextMuted);
      setMuted(nextMuted);
    },
    [audio, muted],
  );

  const handleToggleFullscreen = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.currentTarget.blur();
      audio?.unlock();
      if (typeof document === "undefined") {
        return;
      }
      if (document.fullscreenElement !== null) {
        void document.exitFullscreen?.().catch(() => undefined);
      } else {
        void document.documentElement?.requestFullscreen?.().catch(() => undefined);
      }
    },
    [audio],
  );

  const handleConnectWheel = useCallback(() => {
    if (connecting || !input.connectWheel) {
      return;
    }
    setConnecting(true);
    let result: Promise<void>;
    try {
      result = Promise.resolve(input.connectWheel());
    } catch {
      setConnecting(false);
      return;
    }
    result
      .then(() => {
        setHud((prev) => ({ ...prev, wheelStatus: input.status() }));
      })
      .catch(() => {
        // Ignore cancelled picker or permission rejection so driving continues uninterrupted.
      })
      .finally(() => {
        setConnecting(false);
      });
  }, [connecting, input]);

  const isCockpit = hud.cameraMode === "cockpit";

  return (
    <main
      ref={viewportRef}
      className={`drive-viewport${touchVisible ? " has-touch-controls" : ""}`}
    >
      <canvas
        ref={canvasRef}
        className="drive-canvas"
        aria-label="Driving viewport"
      />

      <div className="drive-hud">
        <div className="hud-corner hud-top-left">
          <button
            type="button"
            className="hud-pill hud-button"
            onClick={handleCameraToggle}
            aria-label={
              isCockpit ? "Switch to 3rd Person view" : "Switch to Cockpit view"
            }
          >
            <svg
              className="hud-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
            <span>{isCockpit ? "Cockpit" : "3rd Person"}</span>
            <kbd className="hud-kbd">C</kbd>
          </button>
          <button
            type="button"
            className={`hud-pill hud-button hud-audio-button${muted ? " is-muted" : ""}`}
            onClick={handleToggleMute}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            aria-pressed={muted}
            title={muted ? "Unmute sound" : "Mute sound"}
          >
            {muted ? (
              <svg
                className="hud-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            ) : (
              <svg
                className="hud-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
          </button>
          {canFullscreen && (
            <button
              type="button"
              className="hud-pill hud-button hud-audio-button"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              aria-pressed={isFullscreen}
              title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            >
              {isFullscreen ? (
                <svg
                  className="hud-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                  <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                  <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                  <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                </svg>
              ) : (
                <svg
                  className="hud-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                  <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                  <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                  <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
                </svg>
              )}
            </button>
          )}
        </div>

        <div className="hud-corner hud-top-right">
          {(hud.wheelStatus === "disconnected" ||
            (hud.wheelStatus === "connected-gamepad" &&
              Boolean(input.connectWheel))) && (
            <button
              type="button"
              className="hud-pill hud-button"
              onClick={handleConnectWheel}
              disabled={connecting}
              title="Pair Thrustmaster T80 over WebHID for full steering wheel support"
            >
              <svg
                className="hud-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="2" />
                <path d="M12 3v7M3.5 14l6.5-2M20.5 14L14 12" />
              </svg>
              <span>
                {hud.wheelStatus === "connected-gamepad"
                  ? "Connect T80"
                  : "Connect Wheel"}
              </span>
            </button>
          )}
          {hud.wheelStatus === "connected-webhid" && (
            <div
              className="hud-pill hud-wheel-badge"
              aria-label="Steering wheel connected"
            >
              <span className="hud-dot" aria-hidden="true" />
              <span>T80</span>
            </div>
          )}
          {hud.wheelStatus === "connected-gamepad" && !input.connectWheel && (
            <div
              className="hud-pill hud-wheel-badge"
              aria-label="Steering wheel connected"
            >
              <span className="hud-dot" aria-hidden="true" />
              <span>Wheel</span>
            </div>
          )}
        </div>

        <div className="hud-corner hud-bottom-right">
          <div className="hud-pill hud-speedometer" aria-label="Speedometer">
            <span className={`hud-gear hud-gear-${hud.gear}`} aria-label="Gear">
              {gearLabel(hud.gear)}
            </span>
            <div className="hud-speed">
              <span className="hud-speed-value" data-testid="speed-value">
                {hud.speedKmh}
              </span>
              <span className="hud-speed-unit">km/h</span>
            </div>
          </div>
        </div>
      </div>

      <TouchControls
        onInputChange={handleTouchInput}
        onVisibilityChange={setTouchVisible}
      />
    </main>
  );
}
