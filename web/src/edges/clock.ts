import type { Clock, FrameCallback, FrameHandle, FrameScheduler } from "../core";

export class SystemClock implements Clock {
  nowMs(): number {
    return performance.now();
  }
}

export class BrowserFrameScheduler implements FrameScheduler {
  requestFrame(callback: FrameCallback): FrameHandle {
    return window.requestAnimationFrame(callback);
  }

  cancelFrame(handle: FrameHandle): void {
    window.cancelAnimationFrame(handle);
  }
}
