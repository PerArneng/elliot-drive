import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  LocalSimulationEngine,
  TOUCH_FADE_DELAY_SECS,
  type AppEdges,
  type Clock,
  type EngineAudio,
  type FrameCallback,
  type FrameHandle,
  type FrameScheduler,
  type InputSource,
  type WorldRenderer,
} from "../core";
import {
  NEUTRAL_DRIVE_INPUT,
  type DriveInput,
  type DriveSnapshot,
  type WheelConnectionStatus,
} from "../types/drive";
import { App } from "./App";
import { EdgesProvider } from "./EdgesContext";

class ManualClock implements Clock {
  private currentMs = 0;

  nowMs(): number {
    return this.currentMs;
  }

  advance(ms: number): void {
    this.currentMs += ms;
  }
}

class FakeScheduler implements FrameScheduler {
  private nextHandle = 1;
  private readonly callbacks = new Map<FrameHandle, FrameCallback>();

  requestFrame(callback: FrameCallback): FrameHandle {
    const handle = this.nextHandle++;
    this.callbacks.set(handle, callback);
    return handle;
  }

  cancelFrame(handle: FrameHandle): void {
    this.callbacks.delete(handle);
  }

  stepFrames(count: number, clock: ManualClock, frameMs = 16.67): void {
    for (let i = 0; i < count; i++) {
      clock.advance(frameMs);
      const batch = [...this.callbacks.entries()];
      if (batch.length === 0) {
        return;
      }
      this.callbacks.clear();
      for (const [, callback] of batch) {
        callback(clock.nowMs());
      }
    }
  }
}

class FakeInput implements InputSource {
  current: DriveInput = NEUTRAL_DRIVE_INPUT;
  touchInput: DriveInput = NEUTRAL_DRIVE_INPUT;
  wheelStatus: WheelConnectionStatus = "disconnected";
  connectCalls = 0;
  connectBehavior: () => Promise<void> = async () => {
    this.wheelStatus = "connected-webhid";
  };
  private queuedToggle = false;

  read(): DriveInput {
    const cameraToggle = this.current.cameraToggle || this.queuedToggle;
    this.queuedToggle = false;
    return {
      steering: this.current.steering !== 0 ? this.current.steering : this.touchInput.steering,
      gas: this.current.gas || this.touchInput.gas,
      brakeReverse: this.current.brakeReverse || this.touchInput.brakeReverse,
      cameraToggle,
      horn: Boolean(this.current.horn) || Boolean(this.touchInput.horn),
    };
  }

  status(): WheelConnectionStatus {
    return this.wheelStatus;
  }

  async connectWheel(): Promise<void> {
    this.connectCalls += 1;
    await this.connectBehavior();
  }

  triggerCameraToggle(): void {
    this.queuedToggle = true;
  }

  setTouchInput(input: DriveInput): void {
    this.touchInput = input;
  }

  dispose(): void {}
}

class FakeRenderer implements WorldRenderer {
  mounted = false;
  disposed = false;
  lastSnapshot: DriveSnapshot | null = null;
  lastSize: { width: number; height: number } | null = null;

  mount(): void {
    this.mounted = true;
  }

  setWorld(): void {}

  render(snapshot: DriveSnapshot): void {
    this.lastSnapshot = snapshot;
  }

  resize(width: number, height: number): void {
    this.lastSize = { width, height };
  }

  dispose(): void {
    this.disposed = true;
  }
}

class FakeAudio implements EngineAudio {
  muted = false;
  unlockCalls = 0;
  updateCalls = 0;

  update(): void {
    this.updateCalls += 1;
  }

  unlock(): void {
    this.unlockCalls += 1;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  dispose(): void {}
}

function createTestRig(initialWheelStatus: WheelConnectionStatus = "disconnected") {
  const clock = new ManualClock();
  const scheduler = new FakeScheduler();
  const input = new FakeInput();
  input.wheelStatus = initialWheelStatus;
  const engine = new LocalSimulationEngine();
  const renderer = new FakeRenderer();
  const audio = new FakeAudio();

  const edges: AppEdges = { engine, input, renderer, clock, scheduler, audio };
  return { edges, clock, scheduler, input, engine, renderer, audio };
}

afterEach(() => {
  cleanup();
});

describe("App", () => {
  it("mounts directly into cockpit drive mode with no menus or dialogs", () => {
    const rig = createTestRig();
    const { unmount } = render(
      <EdgesProvider edges={rig.edges}>
        <App />
      </EdgesProvider>,
    );

    expect(screen.getByLabelText("Driving viewport").tagName).toBe("CANVAS");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    expect(rig.renderer.mounted).toBe(true);
    expect(rig.renderer.lastSnapshot?.cameraMode).toBe("cockpit");
    expect(screen.getByText("Cockpit")).toBeTruthy();
    expect(screen.getByText("P")).toBeTruthy();
    expect(screen.getByTestId("speed-value").textContent).toBe("0");
    expect(screen.getByRole("button", { name: /Connect Wheel/i })).toBeTruthy();

    unmount();
    expect(rig.renderer.disposed).toBe(true);
  });

  it("accelerates on gas, brakes, and transitions to reverse on brake/reverse", () => {
    const rig = createTestRig();
    render(
      <EdgesProvider edges={rig.edges}>
        <App />
      </EdgesProvider>,
    );

    // Hold right paddle (gas).
    rig.input.current = { ...NEUTRAL_DRIVE_INPUT, gas: true };
    act(() => {
      rig.scheduler.stepFrames(60, rig.clock);
    });

    const forwardSpeed = Number(screen.getByTestId("speed-value").textContent);
    expect(forwardSpeed).toBeGreaterThan(15);
    expect(screen.getByText("D")).toBeTruthy();
    expect(rig.renderer.lastSnapshot?.z).toBeLessThan(0);

    // Hold left paddle (brake/reverse) until stopped and reversing.
    rig.input.current = { ...NEUTRAL_DRIVE_INPUT, brakeReverse: true };
    act(() => {
      rig.scheduler.stepFrames(150, rig.clock);
    });

    expect(screen.getByText("R")).toBeTruthy();
    expect(rig.renderer.lastSnapshot?.speedMps).toBeLessThan(-1);
    expect(Number(screen.getByTestId("speed-value").textContent)).toBeGreaterThan(3);
  });

  it("toggles camera view between Cockpit and 3rd Person", () => {
    const rig = createTestRig();
    render(
      <EdgesProvider edges={rig.edges}>
        <App />
      </EdgesProvider>,
    );

    expect(screen.getByText("Cockpit")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Switch to 3rd Person view/i }));
    act(() => {
      rig.scheduler.stepFrames(1, rig.clock);
    });

    expect(screen.getByText("3rd Person")).toBeTruthy();
    expect(rig.renderer.lastSnapshot?.cameraMode).toBe("third-person");

    // Advance one neutral frame so the rising-edge detector resets cleanly.
    act(() => {
      rig.scheduler.stepFrames(1, rig.clock);
    });

    fireEvent.click(screen.getByRole("button", { name: /Switch to Cockpit view/i }));
    act(() => {
      rig.scheduler.stepFrames(1, rig.clock);
    });

    expect(screen.getByText("Cockpit")).toBeTruthy();
    expect(rig.renderer.lastSnapshot?.cameraMode).toBe("cockpit");
  });

  it("handles Connect Wheel success, cancellation, and unsupported status", async () => {
    const rig = createTestRig("disconnected");
    rig.input.connectBehavior = async () => {
      throw new Error("User cancelled device chooser");
    };

    const { unmount } = render(
      <EdgesProvider edges={rig.edges}>
        <App />
      </EdgesProvider>,
    );

    // Cancelled picker is ignored cleanly; button remains usable.
    const connectButton = screen.getByRole("button", { name: /Connect Wheel/i });
    await act(async () => {
      fireEvent.click(connectButton);
      await Promise.resolve();
    });
    expect(rig.input.connectCalls).toBe(1);
    expect(screen.getByRole("button", { name: /Connect Wheel/i })).toBeTruthy();

    // Successful connection replaces button with green connected badge.
    rig.input.connectBehavior = async () => {
      rig.input.wheelStatus = "connected-webhid";
    };
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect Wheel/i }));
      await Promise.resolve();
    });
    expect(rig.input.connectCalls).toBe(2);
    expect(screen.queryByRole("button", { name: /Connect Wheel/i })).toBeNull();
    expect(screen.getByLabelText("Steering wheel connected")).toBeTruthy();

    unmount();

    // Unsupported hides wheel control completely.
    const unsupportedRig = createTestRig("unsupported");
    render(
      <EdgesProvider edges={unsupportedRig.edges}>
        <App />
      </EdgesProvider>,
    );
    expect(screen.queryByRole("button", { name: /Connect Wheel/i })).toBeNull();
    expect(screen.queryByLabelText("Steering wheel connected")).toBeNull();
  });

  it("toggles sound mute button and unlocks audio", () => {
    const rig = createTestRig();
    render(
      <EdgesProvider edges={rig.edges}>
        <App />
      </EdgesProvider>,
    );

    expect(rig.audio.updateCalls).toBeGreaterThanOrEqual(1);
    const muteBtn = screen.getByRole("button", { name: "Mute sound" });
    expect(muteBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(muteBtn);
    expect(rig.audio.unlockCalls).toBe(1);
    expect(rig.audio.muted).toBe(true);
    const unmuteBtn = screen.getByRole("button", { name: "Unmute sound" });
    expect(unmuteBtn.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(unmuteBtn);
    expect(rig.audio.unlockCalls).toBe(2);
    expect(rig.audio.muted).toBe(false);
  });

  it("ignores mouse clicks on touch zones and reveals auto-fading controls on touch", () => {
    const dispatchPointer = (
      target: Element,
      type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
      pointerId: number,
      pointerType: "mouse" | "touch",
      clientX = 0,
    ) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        pointerId: { value: pointerId },
        pointerType: { value: pointerType },
        clientX: { value: clientX },
        clientY: { value: 300 },
        isPrimary: { value: true },
        button: { value: 0 },
      });
      act(() => {
        target.dispatchEvent(event);
      });
    };

    const rig = createTestRig();
    render(
      <EdgesProvider edges={rig.edges}>
        <App />
      </EdgesProvider>,
    );

    const overlay = screen.getByTestId("touch-controls");
    const leftZone = screen.getByTestId("touch-zone-left");
    const wheel = screen.getByTestId("touch-wheel");
    const gasPedal = screen.getByTestId("touch-pedal-gas");
    const brakePedal = screen.getByTestId("touch-pedal-brake");
    const hornButton = screen.getByTestId("touch-button-horn");

    // Starts hidden until touched.
    expect(overlay.getAttribute("data-visible")).toBe("false");
    expect(wheel.getAttribute("data-visible")).toBe("false");

    // Desktop mouse clicks never pop up touch controls.
    dispatchPointer(leftZone, "pointerdown", 1, "mouse", 100);
    dispatchPointer(gasPedal, "pointerdown", 2, "mouse", 600);
    expect(overlay.getAttribute("data-visible")).toBe("false");

    // Touching left zone shows controls and steers wheel as thumb drags.
    dispatchPointer(leftZone, "pointerdown", 1, "touch", 100);
    expect(overlay.getAttribute("data-visible")).toBe("true");
    expect(wheel.getAttribute("data-visible")).toBe("true");

    dispatchPointer(leftZone, "pointermove", 1, "touch", 175);
    expect(rig.input.touchInput.steering).toBe(1);
    expect(wheel.style.transform).toBe("rotate(110.0deg)");

    // Multi-touch gas + horn while steering.
    dispatchPointer(gasPedal, "pointerdown", 2, "touch", 620);
    dispatchPointer(hornButton, "pointerdown", 3, "touch", 610);
    expect(rig.input.touchInput.gas).toBe(true);
    expect(rig.input.touchInput.horn).toBe(true);
    expect(rig.input.touchInput.steering).toBe(1);

    act(() => {
      rig.scheduler.stepFrames(40, rig.clock);
    });
    expect(Number(screen.getByTestId("speed-value").textContent)).toBeGreaterThan(5);

    // Swap gas -> brake/reverse.
    dispatchPointer(gasPedal, "pointerup", 2, "touch");
    dispatchPointer(hornButton, "pointerup", 3, "touch");
    dispatchPointer(brakePedal, "pointerdown", 4, "touch", 540);
    expect(rig.input.touchInput.gas).toBe(false);
    expect(rig.input.touchInput.brakeReverse).toBe(true);
    expect(rig.input.touchInput.horn).toBe(false);

    // Release all fingers: stays visible briefly, then fades away after TOUCH_FADE_DELAY_SECS.
    dispatchPointer(leftZone, "pointerup", 1, "touch");
    dispatchPointer(brakePedal, "pointerup", 4, "touch");

    act(() => {
      rig.scheduler.stepFrames(10, rig.clock, 100);
    });
    expect(overlay.getAttribute("data-visible")).toBe("true");
    expect(rig.input.touchInput.steering).toBe(0);

    act(() => {
      rig.scheduler.stepFrames(Math.ceil((TOUCH_FADE_DELAY_SECS * 1000) / 100), rig.clock, 100);
    });
    expect(overlay.getAttribute("data-visible")).toBe("false");
    expect(wheel.getAttribute("data-visible")).toBe("false");
  });
});
