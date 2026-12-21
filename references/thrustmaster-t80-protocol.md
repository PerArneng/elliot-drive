# Thrustmaster T80 RW Ferrari 488 GTB – USB Protocol, Linux Support & Web Integration Notes

**Purpose**: Comprehensive technical reference for integrating the Thrustmaster T80 RW Ferrari 488 GTB racing wheel into a Three.js (or other browser-based) driving game, or for Linux development. Compiled from public reverse-engineering efforts, open-source drivers, and official documentation.

**Device**: Thrustmaster T80 Racing Wheel (Ferrari 488 GTB Edition and variants). Entry-level belt-driven (bungee-cord centering) wheel. **No real force feedback motor**.

**USB Vendor/Product IDs**:
- Vendor ID: `0x044F` (ThrustMaster, Inc.)
- Product ID (T80): `0xB668`
- Class: USB HID (0x03)

The device presents as a HID joystick/gamepad. Official Windows drivers exist (Unified Drivers Package), but Linux and browser support rely on generic HID or custom parsing.

---

## Operating Modes

The T80 has two modes, selectable at plug-in time. The mode is stored in the device’s internal memory.

| Mode              | LED Behavior                  | Behavior on PC/Linux                  | Recommended Use                  |
|-------------------|-------------------------------|---------------------------------------|----------------------------------|
| **Racing Wheel Mode** | Solid red (no flash)         | Higher sensitivity, better for racing. Non-standard HID reports that require custom parsing. | Preferred for racing games.     |
| **Gamepad Mode**      | Flashing red                 | Standard-ish gamepad. Better generic HID compatibility. Pedals may map differently. | Easier browser/GamePad API use. |

**How to switch modes** (works on PC and consoles):
1. Unplug the wheel.
2. Hold the **PS** button on the wheel.
3. Plug in the USB cable while holding PS.
4. Release the PS button.
5. Observe the LED: solid = Racing Wheel Mode, flashing = Gamepad Mode.

**Important**:
- Sliding switch on the wheel should be in **PS4** position for PC use.
- Connect directly to a USB port (avoid hubs/extensions).
- Gamepad Mode has lower sensitivity (adjustable in some contexts via D-pad + paddles).

Official Thrustmaster recommendation: Use **Racing Wheel Mode** for sim/racing games.

---

## USB / HID Protocol (from Reverse Engineering)

### Key Sources
- [kapijawastaken/hid-t80](https://github.com/kapijawastaken/hid-t80) – Most complete open-source Linux kernel module (based on earlier work).
- [aregnak/hid-t80](https://github.com/aregnak/hid-t80) – Earlier experimental version.
- Linux HID subsystem + raw report analysis.

### Report Characteristics
- Reports are relatively large: **≥ 49 bytes** (driver rejects smaller reports).
- Analog axes use **16-bit little-endian** values.
- In Racing Wheel Mode the standard HID report descriptor is incomplete or incorrect for full functionality, so custom `raw_event` parsing is required (as done in the Linux modules).

### Axis Mapping (Racing Wheel Mode / custom driver)
From `kapijawastaken/hid-t80` `t80_raw_event`:

| Axis          | Byte Offsets          | Encoding                          | Notes |
|---------------|-----------------------|-----------------------------------|-------|
| **Steering**  | `data[43]` (LSB), `data[44]` (MSB) | `u16 = (data[44] << 8) \| data[43]` | Full range ~0–65535. Center is calibrated (auto or manual). |
| **Gas (Throttle)** | `data[45]` (LSB), `data[46]` (MSB) | `u16 = (data[46] << 8) \| data[45]` | Pedal. |
| **Brake**     | `data[47]` (LSB), `data[48]` (MSB) | `u16 = (data[48] << 8) \| data[47]` | Pedal. |

**Steering calibration notes**:
- Center position varies slightly after power-on / self-test.
- Drivers often auto-calibrate by sampling when the wheel is stable (change < threshold over N samples) and treat that as center.
- Map the raw 16-bit value relative to center into a signed range (e.g., -1.0 to +1.0 or 0–65535 centered at 32768).

### Button Mapping (from the same driver)
Buttons are bit-packed in early report bytes:

**`data[5]` (b5)**:
- Lower 4 bits (`b5 & 0x0F`): D-pad / hat
  - 0,1,7 → Up
  - 1,2,3 → Right
  - 3,4,5 → Down
  - 5,6,7 → Left
- Face buttons:
  - `b5 & 0x80` → West (X / Square equivalent)
  - `b5 & 0x20` → South (A / Cross)
  - `b5 & 0x40` → East (B / Circle)
  - `b5 & 0x10` → North (Y / Triangle)

**`data[6]` (b6)**:
- `b6 & 0x01` → Left bumper / TL
- `b6 & 0x02` → Right bumper / TR
- `b6 & 0x04` → Left trigger / TL2
- `b6 & 0x08` → Right trigger / TR2
- `b6 & 0x10` → Select / Back
- `b6 & 0x20` → Start
- `b6 & 0x40` → Left thumb / L3
- `b6 & 0x80` → Right thumb / R3

**Note**: PS button is reportedly not fully working in the open-source driver.

### Gamepad Mode
In Gamepad Mode the device presents closer to a standard HID gamepad. Axes and buttons are more likely to be correctly interpreted by the generic HID stack or the browser Gamepad API. Pedals may appear as X/Y axes instead of dedicated wheel/pedal axes.

---

## Open Source Projects (Linux)

### Primary
1. **kapijawastaken/hid-t80**  
   - https://github.com/kapijawastaken/hid-t80  
   - Most complete community driver.  
   - Kernel module that overrides raw events.  
   - Handles steering, gas, brake, D-pad, face buttons, shoulder buttons.  
   - Auto-calibration for steering center.  
   - GPL. Based on earlier reverse engineering.

2. **aregnak/hid-t80**  
   - https://github.com/aregnak/hid-t80  
   - Earlier experimental version. Partial functionality (steering, pedals, some buttons).

### Related Thrustmaster Ecosystem
- **hid-tmff2** (Kimplul): Main modern force-feedback driver for T300, T248, TX, T128, etc. T80 is *not* in the same protocol family.
- **hid-thrustmaster** (mainline kernel): Initialization for higher-end wheels that start as generic `044F:B65D`.
- **t150_driver** / **tmdrv**: For T150 / TMX family.
- **linux-steering-wheels** (berarma): Compatibility tracking list. T80 appears as basic HID (`044f:b668`).

**Linux usage tips**:
- Gamepad Mode often works with generic `evdev` / `joydev` without a custom module.
- Racing Wheel Mode benefits from the custom `hid-t80` module.
- Tools: `evtest`, `jstest`, `oversteer` (may need mapping), `jscal` for calibration.
- udev rules may be needed for permissions on `/dev/input/event*` or hidraw.

---

## Browser / Web Integration (WebHID & WebUSB)

### Recommendation: Prefer **WebHID**
The T80 is a USB HID device. The modern browser API for this is **WebHID** (`navigator.hid`), not raw WebUSB.

**WebHID advantages**:
- Designed for HID devices.
- Can request devices by vendor/product ID.
- Receives input reports directly.
- Works in Chrome/Edge (Chromium-based). Firefox support is more limited.

**Minimal WebHID sketch for Three.js**:

```javascript
const VENDOR_ID = 0x044F;
const PRODUCT_ID = 0xB668;

async function connectWheel() {
  const devices = await navigator.hid.requestDevice({
    filters: [{ vendorId: VENDOR_ID, productId: PRODUCT_ID }]
  });
  if (!devices.length) return null;
  const device = devices[0];
  await device.open();
  device.addEventListener('inputreport', (event) => {
    const data = new Uint8Array(event.data.buffer);
    // Parse according to mode and offsets above
    if (data.length >= 49) {
      const steering = (data[44] << 8) | data[43];
      const gas     = (data[46] << 8) | data[45];
      const brake   = (data[48] << 8) | data[47];
      // Normalize and feed into your vehicle physics / Three.js controls
    }
  });
  return device;
}
```

### Gamepad API Alternative
If you put the wheel in **Gamepad Mode**, try the standard Gamepad API:

```javascript
window.addEventListener('gamepadconnected', (e) => {
  const gp = e.gamepad;
  // Poll gp.axes and gp.buttons in your game loop
});
```

This is simpler but may have less precision or different axis mapping than Racing Wheel Mode.

### WebUSB
Possible but more painful. You would need to claim the HID interface (which the OS HID driver often already owns). WebHID is the correct and supported path.

**Browser requirements**:
- Secure context (HTTPS or localhost).
- User gesture required for `requestDevice()`.
- Permissions persist per origin.

---

## Practical Advice for a Three.js Driving Game

1. **Start with Gamepad Mode** + Gamepad API for quickest progress.
2. If you need higher resolution / correct racing mapping, switch to Racing Wheel Mode + WebHID and parse the raw reports using the offsets above.
3. Implement steering center calibration (sample when wheel is still).
4. Map:
   - Steering → vehicle steering angle
   - Gas → throttle
   - Brake → brake
   - Buttons → gear up/down, look, reset, etc.
5. The wheel has no FFB motor — only a passive centering bungee. You cannot send force feedback effects.
6. Pedals are included (gas + brake; clutch may be present on some kits but is often combined or absent).
7. Test thoroughly: report size, endianness, and button bit positions can vary slightly with firmware or mode.

---

## Official Resources
- Thrustmaster Support: https://support.thrustmaster.com/en/product/t80rw-en/
- Knowledge base articles on modes, PC setup, and troubleshooting.
- Manuals describing Gamepad vs Racing Wheel Mode.

---

## Summary for AI / Implementation

- **USB ID**: `044F:B668`
- **Best Linux driver**: `kapijawastaken/hid-t80`
- **Best browser path**: WebHID (or Gamepad API in Gamepad Mode)
- **Key report offsets (Racing mode)**: Steering 43-44, Gas 45-46, Brake 47-48 (16-bit LE)
- **No force feedback**
- **Two modes**: Prefer Racing Wheel Mode for sensitivity; Gamepad Mode for easier generic support

This document should give a solid foundation for implementing wheel support in a Three.js driving game or further Linux development.

*Compiled from public sources as of late 2025/early 2026. Always verify with live device dumps if possible.*
