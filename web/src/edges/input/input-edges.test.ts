import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_T80_CALIBRATION_CONFIG,
  T80_CAMERA_TOGGLE_MASK,
  T80_FACE_BUTTONS_OFFSET,
  T80_PRODUCT_ID,
  T80_RIGHT_PADDLE_MASK,
  T80_SHOULDER_BUTTONS_OFFSET,
  T80_STEERING_LSB_OFFSET,
  T80_STEERING_MSB_OFFSET,
  T80_VENDOR_ID,
  T80_X_AXIS_OFFSET,
} from "../../core/t80-hid";
import {
  CombinedInputSource,
  GamepadInputSource,
  KeyboardInputSource,
  TouchInputSource,
  WebHidT80Source,
  type HidApiLike,
  type HidConnectionEventLike,
  type HidDeviceLike,
  type HidInputReportEventLike,
  type KeyboardEventLike,
  type KeyboardEventTargetLike,
} from "./index";

class FakeHidDevice implements HidDeviceLike {
  readonly vendorId: number;
  readonly productId: number;
  opened = false;
  private listeners: Array<(event: HidInputReportEventLike) => void> = [];

  constructor(vendorId: number, productId: number) {
    this.vendorId = vendorId;
    this.productId = productId;
  }

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  addEventListener(
    _type: "inputreport",
    listener: (event: HidInputReportEventLike) => void,
  ): void {
    this.listeners.push(listener);
  }

  removeEventListener(
    _type: "inputreport",
    listener: (event: HidInputReportEventLike) => void,
  ): void {
    this.listeners = this.listeners.filter((item) => item !== listener);
  }

  emitReport(bytes: Uint8Array, byteOffset = 0, reportId?: number): void {
    const buffer = new ArrayBuffer(bytes.byteLength + byteOffset);
    const viewBytes = new Uint8Array(buffer, byteOffset, bytes.byteLength);
    viewBytes.set(bytes);
    const event: HidInputReportEventLike =
      reportId === undefined
        ? { data: new DataView(buffer, byteOffset, bytes.byteLength) }
        : { data: new DataView(buffer, byteOffset, bytes.byteLength), reportId };
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
}

class FakeHidApi implements HidApiLike {
  private devices: HidDeviceLike[];
  private requestResult: HidDeviceLike[];
  private connectListeners: Array<(event: HidConnectionEventLike) => void> = [];
  private disconnectListeners: Array<(event: HidConnectionEventLike) => void> = [];

  constructor(granted: HidDeviceLike[] = [], requestResult: HidDeviceLike[] = []) {
    this.devices = granted;
    this.requestResult = requestResult;
  }

  async getDevices(): Promise<readonly HidDeviceLike[]> {
    return this.devices;
  }

  async requestDevice(): Promise<readonly HidDeviceLike[]> {
    return this.requestResult;
  }

  addEventListener(
    type: "connect" | "disconnect",
    listener: (event: HidConnectionEventLike) => void,
  ): void {
    if (type === "connect") {
      this.connectListeners.push(listener);
    } else {
      this.disconnectListeners.push(listener);
    }
  }

  removeEventListener(
    type: "connect" | "disconnect",
    listener: (event: HidConnectionEventLike) => void,
  ): void {
    if (type === "connect") {
      this.connectListeners = this.connectListeners.filter((item) => item !== listener);
    } else {
      this.disconnectListeners = this.disconnectListeners.filter((item) => item !== listener);
    }
  }

  emitDisconnect(device: HidDeviceLike): void {
    for (const listener of [...this.disconnectListeners]) {
      listener({ device });
    }
  }
}

class FakeKeyboardTarget implements KeyboardEventTargetLike {
  private keydown: Array<(event: KeyboardEventLike) => void> = [];
  private keyup: Array<(event: KeyboardEventLike) => void> = [];
  private blur: Array<() => void> = [];

  addEventListener(type: "keydown" | "keyup" | "blur", listener: never): void {
    if (type === "keydown") this.keydown.push(listener);
    if (type === "keyup") this.keyup.push(listener);
    if (type === "blur") this.blur.push(listener);
  }

  removeEventListener(type: "keydown" | "keyup" | "blur", listener: never): void {
    if (type === "keydown") this.keydown = this.keydown.filter((fn) => fn !== listener);
    if (type === "keyup") this.keyup = this.keyup.filter((fn) => fn !== listener);
    if (type === "blur") this.blur = this.blur.filter((fn) => fn !== listener);
  }

  press(code: string, repeat = false): boolean {
    let prevented = false;
    const event: KeyboardEventLike = {
      code,
      repeat,
      preventDefault: () => {
        prevented = true;
      },
    };
    for (const fn of [...this.keydown]) fn(event);
    return prevented;
  }

  release(code: string): void {
    for (const fn of [...this.keyup]) fn({ code });
  }

  triggerBlur(): void {
    for (const fn of [...this.blur]) fn();
  }
}

function makeReport(
  steering: number,
  shoulderButtons = 0,
  faceButtons = 0,
  xAxis = 0,
): Uint8Array {
  const bytes = new Uint8Array(49);
  bytes[T80_X_AXIS_OFFSET] = xAxis & 0xff;
  bytes[T80_STEERING_LSB_OFFSET] = steering & 0xff;
  bytes[T80_STEERING_MSB_OFFSET] = (steering >> 8) & 0xff;
  bytes[T80_SHOULDER_BUTTONS_OFFSET] = shoulderButtons;
  bytes[T80_FACE_BUTTONS_OFFSET] = faceButtons;
  return bytes;
}

describe("input edges", () => {
  it("reports unsupported when WebHID is unavailable", () => {
    const source = new WebHidT80Source({ hid: null });
    expect(source.status()).toBe("unsupported");
    expect(source.read(0.016).steering).toBe(0);
    source.dispose();
  });

  it("auto-reconnects a previously granted T80, handles sliced DataView reports, and disconnects cleanly", async () => {
    const device = new FakeHidDevice(T80_VENDOR_ID, T80_PRODUCT_ID);
    const hid = new FakeHidApi([device]);
    const source = new WebHidT80Source({
      hid,
      calibrationConfig: {
        ...DEFAULT_T80_CALIBRATION_CONFIG,
        stableSampleCount: 2,
      },
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(source.status()).toBe("connected-webhid");

    device.emitReport(makeReport(33000), 4);
    device.emitReport(makeReport(33000), 4);
    device.emitReport(
      makeReport(65535, T80_RIGHT_PADDLE_MASK, T80_CAMERA_TOGGLE_MASK),
      4,
    );

    expect(source.read(0.016)).toEqual({
      steering: 1,
      gas: true,
      brakeReverse: false,
      cameraToggle: true,
      horn: false,
    });

    hid.emitDisconnect(device);
    expect(source.status()).toBe("disconnected");
    expect(source.read(0.016).gas).toBe(false);
    source.dispose();
  });

  it("prepends non-zero reportId so WebHID byte offsets match hid-t80 and logs first report once", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const device = new FakeHidDevice(T80_VENDOR_ID, T80_PRODUCT_ID);
      const hid = new FakeHidApi([device]);
      const source = new WebHidT80Source({ hid });

      await Promise.resolve();
      await Promise.resolve();

      // WebHID strips reportId byte 0 from event.data.
      const full16 = makeReport(33000);
      device.emitReport(full16.slice(1), 0, 1);
      device.emitReport(
        makeReport(65535, T80_RIGHT_PADDLE_MASK, T80_CAMERA_TOGGLE_MASK).slice(1),
        0,
        1,
      );

      // Steers immediately using nominal center even before calibration locks,
      // and keeps using 16-bit steering at full lock (65535) after seeing 33000.
      expect(source.read(0.016)).toEqual({
        steering: 1,
        gas: true,
        brakeReverse: false,
        cameraToggle: true,
        horn: false,
      });
      expect(infoSpy).toHaveBeenCalledTimes(1);
      source.dispose();
    } finally {
      infoSpy.mockRestore();
    }
  });

  it("steers immediately via 8-bit X-axis fallback when reportId is stripped and 16-bit bytes are zero", async () => {
    const device = new FakeHidDevice(T80_VENDOR_ID, T80_PRODUCT_ID);
    const hid = new FakeHidApi([device]);
    const source = new WebHidT80Source({ hid });

    await Promise.resolve();
    await Promise.resolve();

    const packet = makeReport(0, T80_RIGHT_PADDLE_MASK, 0, 0);
    device.emitReport(packet.slice(1), 0, 1);

    expect(source.read(0.016)).toEqual({
      steering: -1,
      gas: true,
      brakeReverse: false,
      cameraToggle: false,
      horn: false,
    });
    source.dispose();
  });

  it("clears held keys on blur and prevents default on driving keys", () => {
    const target = new FakeKeyboardTarget();
    const source = new KeyboardInputSource({ target });

    expect(target.press("ArrowUp")).toBe(true);
    expect(target.press("Space")).toBe(true);
    expect(source.read(0.05).gas).toBe(true);

    target.triggerBlur();
    expect(source.read(0.05).gas).toBe(false);
    source.dispose();
  });

  it("latches a fast KeyC/KeyV tap between frames and ignores repeat events", () => {
    const target = new FakeKeyboardTarget();
    const source = new KeyboardInputSource({ target });

    // Fast tap: keydown + keyup both happen before read().
    expect(target.press("KeyC")).toBe(true);
    target.release("KeyC");
    expect(source.read(0.016).cameraToggle).toBe(true);
    expect(source.read(0.016).cameraToggle).toBe(false);

    // Repeat while held does not re-trigger, even for KeyV.
    expect(target.press("KeyV")).toBe(true);
    expect(source.read(0.016).cameraToggle).toBe(true);
    expect(target.press("KeyV", true)).toBe(true);
    expect(source.read(0.016).cameraToggle).toBe(false);
    target.release("KeyV");

    // Fast tap cleared on blur.
    target.press("KeyC");
    target.release("KeyC");
    target.triggerBlur();
    expect(source.read(0.016).cameraToggle).toBe(false);
    source.dispose();
  });

  it("combines sources with priority, rising-edge camera toggle, and programmatic trigger", () => {
    const target = new FakeKeyboardTarget();
    const webhid = new WebHidT80Source({ hid: null });
    const gamepad = new GamepadInputSource({
      getGamepads: () => [
        {
          id: "Thrustmaster T80",
          connected: true,
          axes: [0.53],
          buttons: [
            { pressed: false },
            { pressed: false },
            { pressed: false },
            { pressed: false },
            { pressed: false },
            { pressed: true },
          ],
        },
      ],
    });
    const keyboard = new KeyboardInputSource({ target });
    const combined = new CombinedInputSource({ webhid, gamepad, keyboard });

    expect(combined.status()).toBe("connected-gamepad");
    target.press("ArrowLeft");
    const first = combined.read(0.05);
    expect(first.steering).toBeCloseTo(0.5, 4);
    expect(first.gas).toBe(true);
    expect(first.cameraToggle).toBe(false);

    combined.triggerCameraToggle();
    expect(combined.read(0.05).cameraToggle).toBe(true);
    expect(combined.read(0.05).cameraToggle).toBe(false);

    combined.dispose();
  });

  it("integrates TouchInputSource into CombinedInputSource with steering priority and cleanup", () => {
    const target = new FakeKeyboardTarget();
    const webhid = new WebHidT80Source({ hid: null });
    const gamepad = new GamepadInputSource({ getGamepads: () => [] });
    const touch = new TouchInputSource();
    const keyboard = new KeyboardInputSource({ target });
    const combined = new CombinedInputSource({ webhid, gamepad, touch, keyboard });

    expect(touch.status()).toBe("unsupported");
    expect(combined.status()).toBe("disconnected");

    // Touch beats keyboard steering and OR-combines pedals and horn.
    target.press("ArrowLeft");
    combined.setTouchInput({
      steering: 2.5,
      gas: true,
      brakeReverse: false,
      cameraToggle: false,
      horn: true,
    });
    expect(combined.read(0.05)).toEqual({
      steering: 1,
      gas: true,
      brakeReverse: false,
      cameraToggle: false,
      horn: true,
    });

    // NaN touch steering sanitizes to 0 and falls back to keyboard.
    combined.setTouchInput({
      steering: Number.NaN,
      gas: false,
      brakeReverse: true,
      cameraToggle: false,
      horn: false,
    });
    const fallback = combined.read(0.05);
    expect(fallback.steering).toBeLessThan(0);
    expect(fallback.brakeReverse).toBe(true);
    expect(fallback.gas).toBe(false);

    // dispose resets touch input cleanly.
    combined.dispose();
    expect(touch.read()).toEqual({
      steering: 0,
      gas: false,
      brakeReverse: false,
      cameraToggle: false,
    });
  });
});
