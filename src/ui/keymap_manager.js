/**
 * Local keyboard shortcut profiles for OmniEng workstation controls.
 * Named presets map selected key combinations; they do not provide integration with the
 * applications whose shortcut conventions they reference.
 */

'use strict';

const KEYMAP_PROFILES = {
  OMNIENG_DEFAULT: {
    name: 'OmniEng Workstation Standard',
    bindings: {
      KeyF: 'ACTION_FIT_VIEWPORT',
      KeyI: 'ACTION_VIEW_ISOMETRIC',
      Digit1: 'ACTION_VIEW_SOLID',
      Digit2: 'ACTION_VIEW_WIREFRAME',
      Digit3: 'ACTION_VIEW_XRAY',
      Digit4: 'ACTION_VIEW_FEA_STRESS',
      KeyC: 'ACTION_TOGGLE_SECTION_CLIP',
      KeyM: 'ACTION_TOGGLE_CALIPER_MEASURE',
      'Ctrl+KeyK': 'ACTION_OPEN_COMMAND_PALETTE',
      'Ctrl+KeyJ': 'ACTION_TOGGLE_AI_DOCK',
      'Ctrl+KeyS': 'ACTION_SAVE_PROJECT',
      'Ctrl+KeyZ': 'ACTION_UNDO',
      'Ctrl+KeyY': 'ACTION_REDO',
      'Ctrl+Shift+KeyZ': 'ACTION_REDO',
      'Ctrl+Alt+KeyQ': 'ACTION_TOGGLE_QUAD_VIEW'
    }
  },
  CATIA_V5: {
    name: 'Dassault Systèmes CATIA V5',
    bindings: {
      F3: 'ACTION_TOGGLE_SPEC_TREE',
      KeyF: 'ACTION_FIT_VIEWPORT',
      'Ctrl+KeyK': 'ACTION_OPEN_COMMAND_PALETTE',
      'Ctrl+KeyZ': 'ACTION_UNDO',
      'Ctrl+KeyY': 'ACTION_REDO',
      'Ctrl+Shift+KeyZ': 'ACTION_REDO',
      Digit1: 'ACTION_VIEW_SOLID',
      Digit2: 'ACTION_VIEW_WIREFRAME',
      KeyM: 'ACTION_TOGGLE_CALIPER_MEASURE'
    }
  },
  SIEMENS_NX: {
    name: 'Siemens NX / Unigraphics',
    bindings: {
      Home: 'ACTION_FIT_VIEWPORT',
      End: 'ACTION_VIEW_ISOMETRIC',
      F8: 'ACTION_ALIGN_ORTHOGONAL_VIEW',
      'Ctrl+KeyS': 'ACTION_SAVE_PROJECT',
      'Ctrl+KeyZ': 'ACTION_UNDO',
      'Ctrl+KeyY': 'ACTION_REDO',
      'Ctrl+Shift+KeyZ': 'ACTION_REDO'
    }
  },
  SOLIDWORKS: {
    name: 'Dassault SolidWorks',
    bindings: {
      KeyF: 'ACTION_FIT_VIEWPORT',
      'Ctrl+Digit7': 'ACTION_VIEW_ISOMETRIC',
      Space: 'ACTION_OPEN_ORIENTATION_DIALOG',
      KeyZ: 'ACTION_ZOOM_OUT',
      'Shift+KeyZ': 'ACTION_ZOOM_IN'
    }
  },
  BLENDER: {
    name: 'Blender 4.x',
    bindings: {
      Numpad1: 'ACTION_VIEW_FRONT',
      Numpad3: 'ACTION_VIEW_RIGHT',
      Numpad7: 'ACTION_VIEW_TOP',
      Numpad0: 'ACTION_VIEW_CAMERA',
      Numpad5: 'ACTION_TOGGLE_PERSP_ORTHO',
      KeyG: 'ACTION_TRANSLATE_SELECTION',
      KeyR: 'ACTION_ROTATE_SELECTION',
      KeyS: 'ACTION_SCALE_SELECTION'
    }
  }
};

// P&ID stage double-fire guard (manager-level mirror of app.js's
// _pidStageOwnsKeys / _PID_STAGE_SUPPRESSED_KEYMAP_ACTIONS): while the P&ID
// studio occupies the inline stage, its own keydown handler owns
// fit/iso/measure/undo/redo/camera-preset digits, so handleKeyboardEvent
// must not dispatch those actions (app.js's boot-registered listener runs
// first and calls handleKeyboardEvent before the PID handler sees the
// event). Global actions (palette, AI dock, save) are not suppressed.
// Keep this set in sync with app.js.
const PID_STAGE_SUPPRESSED_ACTIONS = new Set([
  'ACTION_FIT_VIEWPORT',
  'ACTION_FIT_ALL',
  'ACTION_VIEW_ISOMETRIC',
  'ACTION_VIEW_ISO',
  'ACTION_VIEW_SOLID',
  'ACTION_VIEW_WIREFRAME',
  'ACTION_VIEW_XRAY',
  'ACTION_VIEW_FEA_STRESS',
  'ACTION_VIEW_FRONT',
  'ACTION_VIEW_BACK',
  'ACTION_VIEW_TOP',
  'ACTION_VIEW_BOTTOM',
  'ACTION_VIEW_RIGHT',
  'ACTION_VIEW_LEFT',
  'ACTION_VIEW_CAMERA',
  'ACTION_ALIGN_ORTHOGONAL_VIEW',
  'ACTION_OPEN_ORIENTATION_DIALOG',
  'ACTION_ZOOM_IN',
  'ACTION_ZOOM_OUT',
  'ACTION_TOGGLE_PERSP_ORTHO',
  'ACTION_TOGGLE_QUAD_VIEW',
  'ACTION_TRANSLATE_SELECTION',
  'ACTION_ROTATE_SELECTION',
  'ACTION_SCALE_SELECTION',
  'ACTION_TOGGLE_SPEC_TREE',
  'ACTION_TOGGLE_SECTION_CLIP',
  'ACTION_TOGGLE_CALIPER_MEASURE',
  'ACTION_UNDO',
  'ACTION_REDO'
]);

function _isPidStageActiveForKeymap() {
  try {
    if (typeof window !== 'undefined' && window.__omniPidStageActive === true) return true;
  } catch (_) {}
  try {
    if (typeof document === 'undefined') return false;
    if (document.body?.classList?.contains('pid-workspace-active')) return true;
    const host = typeof document.getElementById === 'function' ? document.getElementById('pid-stage-host') : null;
    return Boolean(host && !host.hidden && host.classList?.contains('active'));
  } catch (_) {
    return false;
  }
}

class KeymapManager {
  constructor(activeProfile = 'OMNIENG_DEFAULT') {
    this.currentProfile = activeProfile;
    this.customBindings = new Map();
    this.actionListeners = new Map();
  }

  setProfile(profileName) {
    if (!KEYMAP_PROFILES[profileName]) {
      throw new Error(`Unknown keymap profile: ${profileName}`);
    }
    this.currentProfile = profileName;
    return KEYMAP_PROFILES[profileName];
  }

  getProfilesList() {
    return Object.keys(KEYMAP_PROFILES).map((key) => ({
      key,
      name: KEYMAP_PROFILES[key].name,
      isActive: key === this.currentProfile
    }));
  }

  getBinding(keyCombination) {
    // Custom user override takes precedence
    if (this.customBindings.has(keyCombination)) {
      return this.customBindings.get(keyCombination);
    }
    const profile = KEYMAP_PROFILES[this.currentProfile];
    return profile ? profile.bindings[keyCombination] || null : null;
  }

  setCustomBinding(keyCombination, actionId) {
    this.customBindings.set(keyCombination, actionId);
    this.saveToStorage();
  }

  resetCustomBindings() {
    this.customBindings.clear();
    this.saveToStorage();
  }

  exportCustomBindings() {
    const obj = {};
    for (const [k, v] of this.customBindings.entries()) {
      obj[k] = v;
    }
    return JSON.stringify({ profile: this.currentProfile, bindings: obj }, null, 2);
  }

  importCustomBindings(jsonString) {
    try {
      const data = typeof jsonString === 'string' ? JSON.parse(jsonString) : jsonString;
      if (data.profile && KEYMAP_PROFILES[data.profile]) {
        this.setProfile(data.profile);
      }
      if (data.bindings) {
        for (const [k, v] of Object.entries(data.bindings)) {
          this.customBindings.set(k, v);
        }
      }
      this.saveToStorage();
      return true;
    } catch (_) {
      return false;
    }
  }

  saveToStorage() {
    try {
      if (typeof localStorage === 'undefined') return;
      const data = {
        profile: this.currentProfile,
        custom: Object.fromEntries(this.customBindings)
      };
      localStorage.setItem('omnieng_workstation_keymaps', JSON.stringify(data));
    } catch (_) {}
  }

  restoreFromStorage() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem('omnieng_workstation_keymaps');
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.profile && KEYMAP_PROFILES[data.profile]) {
        this.currentProfile = data.profile;
      }
      if (data.custom) {
        for (const [k, v] of Object.entries(data.custom)) {
          this.customBindings.set(k, v);
        }
      }
    } catch (_) {}
  }

  onAction(actionId, callback) {
    if (!this.actionListeners.has(actionId)) {
      this.actionListeners.set(actionId, []);
    }
    this.actionListeners.get(actionId).push(callback);
  }

  dispatchAction(actionId, event = null) {
    const listeners = this.actionListeners.get(actionId);
    if (listeners) {
      for (const cb of listeners) {
        cb(event);
      }
      return true;
    }
    return false;
  }

  _applyViewportAction(actionId, viewport) {
    if (!actionId || !viewport) return false;
    switch (actionId) {
      case 'ACTION_ZOOM_IN':
        if (typeof viewport._zoomAtCursor === 'function') {
          viewport._zoomAtCursor(-120);
        } else if (Number.isFinite(viewport.cameraDistance)) {
          viewport.cameraDistance = Math.max(25, viewport.cameraDistance * 0.85);
          if (typeof viewport.updateCameraPosition === 'function') viewport.updateCameraPosition();
        }
        return true;
      case 'ACTION_ZOOM_OUT':
        if (typeof viewport._zoomAtCursor === 'function') {
          viewport._zoomAtCursor(120);
        } else if (Number.isFinite(viewport.cameraDistance)) {
          viewport.cameraDistance = Math.min(1000, viewport.cameraDistance * 1.18);
          if (typeof viewport.updateCameraPosition === 'function') viewport.updateCameraPosition();
        }
        return true;
      case 'ACTION_VIEW_FRONT':
        if (typeof viewport.setCameraPreset === 'function') viewport.setCameraPreset('front');
        return true;
      case 'ACTION_VIEW_BACK':
        if (typeof viewport.setCameraPreset === 'function') viewport.setCameraPreset('back');
        return true;
      case 'ACTION_VIEW_TOP':
        if (typeof viewport.setCameraPreset === 'function') viewport.setCameraPreset('top');
        return true;
      case 'ACTION_VIEW_BOTTOM':
        if (typeof viewport.setCameraPreset === 'function') viewport.setCameraPreset('bottom');
        return true;
      case 'ACTION_VIEW_RIGHT':
        if (typeof viewport.setCameraPreset === 'function') viewport.setCameraPreset('right');
        return true;
      case 'ACTION_VIEW_LEFT':
        if (typeof viewport.setCameraPreset === 'function') viewport.setCameraPreset('left');
        return true;
      case 'ACTION_VIEW_ISO':
      case 'ACTION_VIEW_ISOMETRIC':
      case 'ACTION_VIEW_CAMERA':
        if (typeof viewport.setCameraPreset === 'function') viewport.setCameraPreset('iso');
        return true;
      case 'ACTION_FIT_ALL':
      case 'ACTION_FIT_VIEWPORT':
        if (typeof viewport.resetCamera === 'function') {
          viewport.resetCamera();
        } else if (typeof viewport.setCameraPreset === 'function') {
          viewport.setCameraPreset('reset');
        }
        return true;
      case 'ACTION_TOGGLE_PERSP_ORTHO':
        if (typeof viewport.togglePerspOrtho === 'function') {
          viewport.togglePerspOrtho();
        } else if (typeof viewport.toggleProjection === 'function') {
          viewport.toggleProjection();
        } else if (typeof viewport.toggleQuadView === 'function') {
          viewport.toggleQuadView();
        }
        return true;
      case 'ACTION_TRANSLATE_SELECTION':
        if (typeof viewport.setGizmoMode === 'function') viewport.setGizmoMode('translate');
        return true;
      case 'ACTION_ROTATE_SELECTION':
        if (typeof viewport.setGizmoMode === 'function') viewport.setGizmoMode('rotate');
        return true;
      case 'ACTION_SCALE_SELECTION':
        if (typeof viewport.setGizmoMode === 'function') viewport.setGizmoMode('scale');
        return true;
      case 'ACTION_TOGGLE_QUAD_VIEW':
        if (typeof viewport.toggleQuadView === 'function') viewport.toggleQuadView();
        return true;
      case 'ACTION_VIEW_SOLID':
        if (typeof viewport.setViewMode === 'function') viewport.setViewMode('shaded');
        return true;
      case 'ACTION_VIEW_WIREFRAME':
        if (typeof viewport.setViewMode === 'function') viewport.setViewMode('wireframe');
        return true;
      case 'ACTION_VIEW_XRAY':
        if (typeof viewport.setViewMode === 'function') viewport.setViewMode('xray');
        return true;
      case 'ACTION_TOGGLE_SECTION_CLIP':
        if (typeof viewport.setClippingPlane === 'function') {
          viewport.setClippingPlane(!viewport.isClipping, viewport.clipAxis || 'y', viewport.clipOffset || 0);
        }
        return true;
      case 'ACTION_TOGGLE_CALIPER_MEASURE':
        if (typeof viewport.toggleMeasureTool === 'function') viewport.toggleMeasureTool();
        return true;
      default:
        return false;
    }
  }

  applyViewportShortcut(event, viewport) {
    if (!event || !viewport) return false;
    // FIP-18 (one owner per chord): an event already handled by an earlier listener
    // (e.g. app.js's direct Ctrl+K palette toggle or arrow-orbit branch) is final.
    if (event.defaultPrevented) return false;
    // P&ID stage: the hidden 3D viewport must not pan/zoom/orbit while the
    // PID handler owns the same keys (WASD/+/-, bound modes) — see
    // PID_STAGE_SUPPRESSED_ACTIONS.
    if (_isPidStageActiveForKeymap()) return false;
    // app.js owns the Arrow* keys (orbit, or Shift+Arrow pan). The viewport pan
    // fall-through below must never also pan for them, even when this method is
    // called directly — WASD/KeyA-D-W-S panning is unaffected.
    const code0 = event.code || '';
    const key0 = event.key || '';
    if (
      code0 === 'ArrowLeft' ||
      code0 === 'ArrowRight' ||
      code0 === 'ArrowUp' ||
      code0 === 'ArrowDown' ||
      key0 === 'ArrowLeft' ||
      key0 === 'ArrowRight' ||
      key0 === 'ArrowUp' ||
      key0 === 'ArrowDown'
    ) {
      return false;
    }
    const targetTag = (
      event.target?.tagName ||
      (typeof document !== 'undefined' && document.activeElement?.tagName) ||
      ''
    ).toLowerCase();
    if (
      targetTag === 'input' ||
      targetTag === 'textarea' ||
      targetTag === 'select' ||
      event.target?.isContentEditable
    ) {
      return false;
    }

    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    const codeOrKey = event.code || event.key;
    if (codeOrKey) {
      parts.push(codeOrKey);
      const combo = parts.join('+');
      const boundAction =
        this.getBinding(combo) ||
        (event.key && event.key !== codeOrKey ? this.getBinding(parts.slice(0, -1).concat(event.key).join('+')) : null);
      if (boundAction && this._applyViewportAction(boundAction, viewport)) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof viewport.ensureAnimationLoop === 'function') viewport.ensureAnimationLoop();
        return true;
      }
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return false;
    }

    const code = event.code || '';
    const key = event.key || '';
    const step = event.shiftKey ? 80 : 32;
    let panDx = 0;
    let panDy = 0;
    let panMatched = false;

    if (code === 'ArrowLeft' || key === 'ArrowLeft' || code === 'KeyA' || key.toLowerCase() === 'a') {
      panDx = step;
      panMatched = true;
    } else if (code === 'ArrowRight' || key === 'ArrowRight' || code === 'KeyD' || key.toLowerCase() === 'd') {
      panDx = -step;
      panMatched = true;
    } else if (code === 'ArrowUp' || key === 'ArrowUp' || code === 'KeyW' || key.toLowerCase() === 'w') {
      panDy = step;
      panMatched = true;
    } else if (code === 'ArrowDown' || key === 'ArrowDown' || code === 'KeyS' || key.toLowerCase() === 's') {
      panDy = -step;
      panMatched = true;
    }

    if (panMatched) {
      if (typeof viewport.panScreen === 'function') {
        viewport.panScreen(panDx, panDy);
      } else if (viewport.target) {
        viewport.target.x -= panDx * 0.5;
        viewport.target.y += panDy * 0.5;
        if (typeof viewport.updateCameraPosition === 'function') viewport.updateCameraPosition();
      }
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof viewport.ensureAnimationLoop === 'function') viewport.ensureAnimationLoop();
      return true;
    }

    if (code === 'Equal' || code === 'NumpadAdd' || key === '+' || key === '=') {
      this._applyViewportAction('ACTION_ZOOM_IN', viewport);
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof viewport.ensureAnimationLoop === 'function') viewport.ensureAnimationLoop();
      return true;
    }

    if (code === 'Minus' || code === 'NumpadSubtract' || key === '-' || key === '_') {
      this._applyViewportAction('ACTION_ZOOM_OUT', viewport);
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof viewport.ensureAnimationLoop === 'function') viewport.ensureAnimationLoop();
      return true;
    }

    return false;
  }

  handleKeyboardEvent(event) {
    // FIP-18 (one owner per chord): never dispatch an action for an event an
    // earlier-registered listener already handled (defaultPrevented). This is
    // the manager-level guard behind app.js's Ctrl+K/Ctrl+Z single-owner paths.
    if (!event || event.defaultPrevented) return false;
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    parts.push(event.code || event.key);

    const combo = parts.join('+');
    const action = this.getBinding(combo);
    if (action) {
      // P&ID stage: never dispatch colliding actions and never preventDefault
      // — the PID studio's later-registered handler must still own the event.
      if (_isPidStageActiveForKeymap() && PID_STAGE_SUPPRESSED_ACTIONS.has(action)) return false;
      event.preventDefault();
      this.dispatchAction(action, event);
      return true;
    }
    return false;
  }
}

// Support both CommonJS and browser window
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { KeymapManager, KEYMAP_PROFILES };
}
if (typeof window !== 'undefined') {
  window.KeymapManager = KeymapManager;
  window.KEYMAP_PROFILES = KEYMAP_PROFILES;
}
