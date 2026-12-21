import type { InputSource } from "../../core/edges";
import {
  DEFAULT_T80_CALIBRATION_CONFIG,
  T80_PRODUCT_ID,
  T80_VENDOR_ID,
  createT80CalibrationState,
  hasValidT80Steering16,
  processT80Report,
  type T80CalibrationConfig,
  type T80CalibrationState,
} from "../../core/t80-hid";
import {
  NEUTRAL_DRIVE_INPUT,
  type DriveInput,
  type WheelConnectionStatus,
} from "../../types/drive";

export interface HidInputReportEventLike {
  readonly data: DataView;
  readonly reportId?: number;
}

export interface HidDeviceLike {
  readonly vendorId: number;
  readonly productId: number;
  readonly opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  addEventListener(
    type: "inputreport",
    listener: (event: HidInputReportEventLike) => void,
  ): void;
  removeEventListener(
    type: "inputreport",
    listener: (event: HidInputReportEventLike) => void,
  ): void;
}

export interface HidConnectionEventLike {
  readonly device: HidDeviceLike;
}

export interface HidApiLike {
  getDevices(): Promise<readonly HidDeviceLike[]>;
  requestDevice(options: {
    readonly filters: readonly {
      readonly vendorId: number;
      readonly productId: number;
    }[];
  }): Promise<readonly HidDeviceLike[]>;
  addEventListener(
    type: "connect" | "disconnect",
    listener: (event: HidConnectionEventLike) => void,
  ): void;
  removeEventListener(
    type: "connect" | "disconnect",
    listener: (event: HidConnectionEventLike) => void,
  ): void;
}

function readBrowserHid(): HidApiLike | null {
  if (typeof navigator === "undefined") {
    return null;
  }
  const candidate = (navigator as Navigator & { hid?: unknown }).hid;
  if (
    candidate === null ||
    candidate === undefined ||
    typeof candidate !== "object"
  ) {
    return null;
  }
  const maybeHid = candidate as Partial<HidApiLike>;
  if (
    typeof maybeHid.getDevices !== "function" ||
    typeof maybeHid.requestDevice !== "function" ||
    typeof maybeHid.addEventListener !== "function" ||
    typeof maybeHid.removeEventListener !== "function"
  ) {
    return null;
  }
  return candidate as HidApiLike;
}

function isT80Device(device: HidDeviceLike): boolean {
  return (
    device.vendorId === T80_VENDOR_ID && device.productId === T80_PRODUCT_ID
  );
}

export interface WebHidT80SourceOptions {
  readonly hid?: HidApiLike | null;
  readonly calibrationConfig?: T80CalibrationConfig;
}

export class WebHidT80Source implements InputSource {
  private readonly hid: HidApiLike | null;
  private readonly calibrationConfig: T80CalibrationConfig;
  private device: HidDeviceLike | null = null;
  private calibration: T80CalibrationState = createT80CalibrationState();
  private hasSeen16BitSteering = false;
  private hasLoggedFirstReport = false;
  private latestInput: DriveInput = NEUTRAL_DRIVE_INPUT;
  private disposed = false;

  private readonly handleInputReport = (
    event: HidInputReportEventLike,
  ): void => {
    const view = event.data;
    const rawBytes = new Uint8Array(
      view.buffer,
      view.byteOffset,
      view.byteLength,
    );
    let bytes = rawBytes;
    if (typeof event.reportId === "number" && event.reportId !== 0) {
      bytes = new Uint8Array(rawBytes.length + 1);
      bytes[0] = event.reportId & 0xff;
      bytes.set(rawBytes, 1);
    }
    if (!this.hasLoggedFirstReport) {
      this.hasLoggedFirstReport = true;
      console.info("T80 first HID input report", {
        reportId: event.reportId,
        len: bytes.length,
        head: Array.from(bytes.slice(0, 10)),
        tail: Array.from(bytes.slice(40, 50)),
      });
    }
    if (!this.hasSeen16BitSteering && hasValidT80Steering16(bytes)) {
      this.hasSeen16BitSteering = true;
    }
    const result = processT80Report(
      bytes,
      this.calibration,
      this.calibrationConfig,
      this.hasSeen16BitSteering,
    );
    if (!result.ok) {
      return;
    }
    this.calibration = result.calibration;
    this.latestInput = result.input;
  };

  private readonly handleConnect = (event: HidConnectionEventLike): void => {
    if (this.disposed || this.device !== null) {
      return;
    }
    if (isT80Device(event.device)) {
      void this.attachDevice(event.device);
    }
  };

  private readonly handleDisconnect = (event: HidConnectionEventLike): void => {
    if (this.device !== null && event.device === this.device) {
      this.detachDevice();
    }
  };

  constructor(options: WebHidT80SourceOptions = {}) {
    this.hid = options.hid === undefined ? readBrowserHid() : options.hid;
    this.calibrationConfig =
      options.calibrationConfig ?? DEFAULT_T80_CALIBRATION_CONFIG;

    if (this.hid !== null) {
      this.hid.addEventListener("connect", this.handleConnect);
      this.hid.addEventListener("disconnect", this.handleDisconnect);
      void this.autoReconnect();
    }
  }

  read(_dtSecs: number): DriveInput {
    void _dtSecs;
    if (this.device === null) {
      return NEUTRAL_DRIVE_INPUT;
    }
    return this.latestInput;
  }

  status(): WheelConnectionStatus {
    if (this.hid === null) {
      return "unsupported";
    }
    return this.device !== null ? "connected-webhid" : "disconnected";
  }

  async connectWheel(): Promise<void> {
    if (this.hid === null || this.disposed) {
      return;
    }
    const devices = await this.hid.requestDevice({
      filters: [{ vendorId: T80_VENDOR_ID, productId: T80_PRODUCT_ID }],
    });
    const selected = devices.find(isT80Device) ?? devices[0];
    if (selected === undefined || this.disposed) {
      return;
    }
    await this.attachDevice(selected);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.hid !== null) {
      this.hid.removeEventListener("connect", this.handleConnect);
      this.hid.removeEventListener("disconnect", this.handleDisconnect);
    }
    this.detachDevice();
  }

  private async autoReconnect(): Promise<void> {
    if (this.hid === null || this.disposed) {
      return;
    }
    try {
      const devices = await this.hid.getDevices();
      if (this.disposed || this.device !== null) {
        return;
      }
      const match = devices.find(isT80Device);
      if (match !== undefined) {
        await this.attachDevice(match);
      }
    } catch {
      // Ignore permission/browser failures during silent auto-reconnect.
    }
  }

  private async attachDevice(device: HidDeviceLike): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (this.device !== null && this.device !== device) {
      this.detachDevice();
    }
    try {
      if (!device.opened) {
        await device.open();
      }
    } catch {
      return;
    }
    if (this.disposed) {
      void device.close().catch(() => undefined);
      return;
    }
    this.device = device;
    this.calibration = createT80CalibrationState();
    this.hasSeen16BitSteering = false;
    this.latestInput = NEUTRAL_DRIVE_INPUT;
    device.addEventListener("inputreport", this.handleInputReport);
  }

  private detachDevice(): void {
    const active = this.device;
    this.device = null;
    this.calibration = createT80CalibrationState();
    this.hasSeen16BitSteering = false;
    this.latestInput = NEUTRAL_DRIVE_INPUT;
    if (active !== null) {
      active.removeEventListener("inputreport", this.handleInputReport);
      if (active.opened) {
        void active.close().catch(() => undefined);
      }
    }
  }
}
