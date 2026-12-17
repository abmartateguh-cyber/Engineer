'use strict';

/**
 * Window sizing geometry for the workstation main window.
 *
 * All bounds are derived from the primary display work area (the usable region
 * below the menu bar / dock / taskbar). The window is never allowed to exceed
 * the work area on either axis, which eliminates bottom/right clipping on
 * small displays (for example a 1440x900 display with an ~835 px tall usable
 * work area, or a 1024x600 display with an ~560 px tall work area).
 *
 * The size caps scale with large displays instead of being fixed at
 * 1440x840:
 *   width  = min(workW, max(1440, floor(workW * 0.92)))
 *   height = min(workH, max(840, floor(workH * 0.94)))
 * For work areas at or above the MIN floors below this is exactly that rule;
 * the MIN floors are retained so sub-floor work areas keep the previous
 * sizing behavior, and small screens are never smaller than before.
 */

const DEFAULT_MAX_WIDTH = 1440;
const DEFAULT_MAX_HEIGHT = 840;
const MIN_WIDTH_FLOOR = 320;
const MIN_HEIGHT_FLOOR = 240;

function computeWindowBounds(workArea = { width: 1440, height: 900 }) {
  const workW = Math.floor(Number(workArea && workArea.width) || 1440);
  const workH = Math.floor(Number(workArea && workArea.height) || 900);

  const width = Math.min(
    Math.max(DEFAULT_MAX_WIDTH, Math.floor(workW * 0.92)),
    Math.max(MIN_WIDTH_FLOOR, workW)
  );
  const height = Math.min(
    Math.max(DEFAULT_MAX_HEIGHT, Math.floor(workH * 0.94)),
    Math.max(MIN_HEIGHT_FLOOR, workH)
  );
  const minWidth = Math.min(1024, workW);
  const minHeight = Math.min(680, workH);

  return { width, height, minWidth, minHeight };
}

module.exports = { computeWindowBounds };
