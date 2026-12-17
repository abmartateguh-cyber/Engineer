/**
 * Experimental WebHID input adapter for viewport navigation.
 * It does not establish compatibility with a particular device model or workstation setup.
 * The mock input path supports local tests; it is not device qualification evidence.
 */

'use strict';

class SpaceMouseController {
  /**
   * @param {Object} viewport3D - Active Viewport3D instance
   * @param {Object} [options]
   * @param {number} [options.sensitivity=1.0] - Sensitivity multiplier
   * @param {number} [options.deadband=4] - Sensor noise deadband threshold
   */
  constructor(viewport3D, options = {}) {
    this.viewport = viewport3D;
    this.sensitivity = options.sensitivity || 1.0;
    this.deadband = options.deadband || 4;
    this.device = null;
    this.isConnected = false;

    // Supported 3Dconnexion USB Vendor & Product IDs
    this.deviceFilters = [
      { vendorId: 0x256f, productId: 0xc626 }, // SpaceNavigator
      { vendorId: 0x256f, productId: 0xc62b }, // SpaceMouse Pro
      { vendorId: 0x256f, productId: 0xc62e }, // SpaceMouse Wireless
      { vendorId: 0x256f, productId: 0xc633 }, // SpaceMouse Enterprise
      { vendorId: 0x256f, productId: 0xc635 }, // SpaceMouse Compact
      { vendorId: 0x046d, productId: 0xc626 } // 3Dconnexion legacy Logitech
    ];

    // Current 6-DOF state
    this.motion = {
      tx: 0,
      ty: 0,
      tz: 0,
      rx: 0,
      ry: 0,
      rz: 0
    };
  }

  /**
   * Prompts the user to select and pair a connected 3Dconnexion SpaceMouse.
   */
  async requestDevice() {
    if (typeof navigator === 'undefined' || !navigator.hid) {
      console.warn('[SpaceMouse] WebHID API is not supported in this environment');
      return false;
    }

    try {
      const devices = await navigator.hid.requestDevice({ filters: this.deviceFilters });
      if (devices.length > 0) {
        return await this.attachDevice(devices[0]);
      }
    } catch (err) {
      const errName = err && typeof err === 'object' ? err.name : '';
      const isExpectedDismissal =
        errName === 'NotAllowedError' ||
        errName === 'AbortError' ||
        errName === 'SecurityError' ||
        errName === 'NotFoundError' ||
        errName === 'NotSupportedError';
      if (isExpectedDismissal) {
        console.warn('[SpaceMouse] Pairing unavailable or cancelled:', err?.message || errName || err);
      } else {
        console.error('[SpaceMouse] Pairing failed:', err);
      }
    }
    return false;
  }

  /**
   * Attaches an opened HID device and binds input report listeners.
   */
  async attachDevice(device) {
    this.device = device;
    if (!this.device.opened) {
      await this.device.open();
    }
    this.isConnected = true;
    this.device.addEventListener('inputreport', (e) => this.handleInputReport(e));
    console.log(`[SpaceMouse] Connected to ${this.device.productName || '3Dconnexion SpaceMouse'}`);
    return true;
  }

  /**
   * Decodes 6-DOF HID reports from the SpaceMouse.
   */
  handleInputReport(event) {
    if (!event) return;
    const { data, reportId } = event;
    if (!data || typeof data.getInt16 !== 'function' || (Number.isFinite(data.byteLength) && data.byteLength < 6)) return;

    if (reportId === 1) {
      // Translation report: 3 x 16-bit signed integers (Little Endian)
      const rawTx = data.getInt16(0, true);
      const rawTy = data.getInt16(2, true);
      const rawTz = data.getInt16(4, true);

      this.motion.tx = Math.abs(rawTx) > this.deadband ? rawTx : 0;
      this.motion.ty = Math.abs(rawTy) > this.deadband ? rawTy : 0;
      this.motion.tz = Math.abs(rawTz) > this.deadband ? rawTz : 0;
    } else if (reportId === 2) {
      // Rotation report: 3 x 16-bit signed integers (Little Endian)
      const rawRx = data.getInt16(0, true);
      const rawRy = data.getInt16(2, true);
      const rawRz = data.getInt16(4, true);

      this.motion.rx = Math.abs(rawRx) > this.deadband ? rawRx : 0;
      this.motion.ry = Math.abs(rawRy) > this.deadband ? rawRy : 0;
      this.motion.rz = Math.abs(rawRz) > this.deadband ? rawRz : 0;
    }

    this.applyMotionToViewport();
  }

  /**
   * Applies the current 6-DOF motion vector to the 3D viewport camera and target.
   */
  applyMotionToViewport() {
    if (!this.viewport) return;

    const scaleTrans = 0.005 * this.sensitivity;
    const scaleRot = 0.0008 * this.sensitivity;

    // Translation (Pan & Zoom) in camera screen space
    if (this.motion.tx !== 0 || this.motion.ty !== 0) {
      const tx = this.motion.tx * scaleTrans;
      const ty = this.motion.ty * scaleTrans;
      if (typeof this.viewport.panScreen === 'function') {
        this.viewport.panScreen(-tx * 8, ty * 8);
      } else if (this.viewport.target) {
        const panFactor = (this.viewport.cameraDistance || 200) * 0.001;
        const dx = tx * panFactor;
        const dy = ty * panFactor;
        const q = this.viewport.camera?.quaternion;
        let right;
        let up;
        if (q && [q.x, q.y, q.z, q.w].every(Number.isFinite)) {
          const rotateByQuat = (vx, vy, vz) => {
            const ix = q.w * vx + q.y * vz - q.z * vy;
            const iy = q.w * vy + q.z * vx - q.x * vz;
            const iz = q.w * vz + q.x * vy - q.y * vx;
            const iw = -q.x * vx - q.y * vy - q.z * vz;
            return {
              x: ix * q.w - iw * q.x - iy * q.z + iz * q.y,
              y: iy * q.w - iw * q.y - iz * q.x + ix * q.z,
              z: iz * q.w - iw * q.z - ix * q.y + iy * q.x
            };
          };
          right = rotateByQuat(1, 0, 0);
          up = rotateByQuat(0, 1, 0);
        } else {
          const theta = this.viewport.cameraAngle?.theta ?? 0;
          const phi = this.viewport.cameraAngle?.phi ?? Math.PI / 2;
          right = { x: Math.cos(theta), y: 0, z: -Math.sin(theta) };
          up = {
            x: -Math.cos(phi) * Math.sin(theta),
            y: Math.sin(phi),
            z: -Math.cos(phi) * Math.cos(theta)
          };
        }
        this.viewport.target.x += right.x * dx + up.x * dy;
        this.viewport.target.y += right.y * dx + up.y * dy;
        this.viewport.target.z += right.z * dx + up.z * dy;
      }
    }

    if (this.motion.tz !== 0 && Number.isFinite(this.viewport.cameraDistance)) {
      this.viewport.cameraDistance = Math.max(
        15,
        Math.min(2500, this.viewport.cameraDistance - this.motion.tz * scaleTrans * 2.0)
      );
    }

    // Rotation (Orbit Theta & Phi)
    if ((this.motion.ry !== 0 || this.motion.rx !== 0) && this.viewport.cameraAngle) {
      this.viewport.cameraAngle.theta += this.motion.ry * scaleRot;
      this.viewport.cameraAngle.phi = Math.max(
        0.05,
        Math.min(Math.PI - 0.05, this.viewport.cameraAngle.phi - this.motion.rx * scaleRot)
      );
    }

    if (typeof this.viewport.updateCameraPosition === 'function') {
      this.viewport.updateCameraPosition();
    }
  }

  /**
   * Injects simulated 6-DOF motion vector for unit testing / CI automation.
   */
  simulateInput({ tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0 }) {
    this.motion = { tx, ty, tz, rx, ry, rz };
    this.applyMotionToViewport();
    return { success: true, motion: this.motion };
  }

  disconnect() {
    if (this.device && this.device.opened) {
      this.device.close();
    }
    this.isConnected = false;
    this.device = null;
  }
}

// Support both CommonJS and browser window
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SpaceMouseController };
}
if (typeof window !== 'undefined') {
  window.SpaceMouseController = SpaceMouseController;
}
