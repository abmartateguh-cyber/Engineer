/**
 * DOM-only renderer for point-to-point viewport measurement feedback.
 */
'use strict';

(function attachMeasurementHudView(global) {
  const TITLES = Object.freeze({
    active: '3D Caliper Measurement Active',
    anchored: 'Point 1 Anchored',
    result: '3D Caliper Result',
    unavailable: '3D Caliper Result'
  });

  function finitePoint(point) {
    return Boolean(point) && [point.x, point.y, point.z].every(Number.isFinite);
  }

  function hydrateHudIcons(hud) {
    const iconsApi = global?.OmniIcons || (typeof window !== 'undefined' ? window?.OmniIcons : null);
    if (!iconsApi || typeof iconsApi.hydrateAll !== 'function' || typeof hud?.querySelectorAll !== 'function') {
      return;
    }
    try {
      iconsApi.hydrateAll(hud);
    } catch (_) {
      // Non-fatal in minimal FakeDocument test mocks
    }
  }

  function renderMeasurementHud(hud, documentRef, state = {}) {
    if (!hud || typeof hud.replaceChildren !== 'function' || typeof documentRef?.createElement !== 'function') {
      return { success: false, error: 'The measurement HUD is unavailable.' };
    }

    const phase = Object.prototype.hasOwnProperty.call(TITLES, state.phase) ? state.phase : 'unavailable';
    const title = documentRef.createElement('div');
    title.className = 'measurement-hud-title';

    const icon = documentRef.createElement('span');
    icon.className = 'icon-slot measurement-hud-icon';
    icon.setAttribute('data-omni-icon', 'caliper');
    icon.setAttribute('data-icon-size', '14');
    icon.setAttribute('aria-hidden', 'true');
    title.appendChild(icon);

    const titleText = documentRef.createElement('span');
    titleText.className = 'measurement-hud-title-text';
    titleText.textContent = TITLES[phase];
    title.appendChild(titleText);

    const content = documentRef.createElement('div');
    let axes = null;
    if (phase === 'active') {
      content.className = 'measurement-hud-message';
      content.textContent = 'Click first 3D vertex or component face to anchor...';
    } else if (phase === 'anchored') {
      content.className = 'measurement-hud-message';
      content.textContent = finitePoint(state.point)
        ? `P1(${state.point.x.toFixed(1)}, ${state.point.y.toFixed(1)}, ${state.point.z.toFixed(1)}) — Click second point...`
        : 'Measurement coordinates are unavailable.';
    } else if (phase === 'result') {
      const delta = state.delta;
      const validResult =
        Number.isFinite(state.distance) &&
        state.distance >= 0 &&
        finitePoint(delta) &&
        delta.x >= 0 &&
        delta.y >= 0 &&
        delta.z >= 0;
      if (validResult) {
        content.className = 'measurement-hud-result';
        content.textContent = `Length: ${state.distance.toFixed(2)} mm`;

        axes = documentRef.createElement('div');
        axes.className = 'measurement-hud-axes';
        axes.textContent = `ΔX: ${delta.x.toFixed(2)} mm | ΔY: ${delta.y.toFixed(2)} mm | ΔZ: ${delta.z.toFixed(2)} mm`;
      } else {
        content.className = 'measurement-hud-message';
        content.textContent = 'Measurement values are unavailable.';
      }
    } else {
      content.className = 'measurement-hud-message';
      content.textContent = 'Measurement values are unavailable.';
    }

    if (axes) {
      hud.replaceChildren(title, content, axes);
    } else {
      hud.replaceChildren(title, content);
    }
    hydrateHudIcons(hud);
    return { success: true };
  }

  function render(arg1, arg2, arg3 = {}) {
    let docRef = arg1;
    let container = arg2;
    const data = arg3;
    if (arg1 && typeof arg1.replaceChildren === 'function') {
      container = arg1;
      docRef = arg2;
    }
    const state = {
      phase: data?.phase || 'result',
      point: data?.point,
      distance: data?.distanceMm !== undefined ? data.distanceMm : data?.distance,
      delta: {
        x: data?.deltaX !== undefined ? data.deltaX : (data?.delta?.x ?? 0),
        y: data?.deltaY !== undefined ? data.deltaY : (data?.delta?.y ?? 0),
        z: data?.deltaZ !== undefined ? data.deltaZ : (data?.delta?.z ?? 0)
      }
    };
    return renderMeasurementHud(container, docRef, state);
  }

  const api = { renderMeasurementHud, render };
  api.OmniMeasurementHudView = api;
  Object.freeze(api);
  if (global) global.OmniMeasurementHudView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis === 'object' ? globalThis : window);
