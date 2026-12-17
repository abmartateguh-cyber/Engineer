/**
 * OmniIcons — Native Precision Engineering SVG Icon System
 *
 * Hand-crafted monochrome vector iconography tailored for CAD, CAE, CFD, EDA,
 * Optics, and ISA-5.1 / ISO 10628 Plant simulation workstations on a crisp
 * 24x24 optical grid (2px live padding, aligned coordinates).
 *
 * Split stroke grammar:
 *  - CAD / 3D geometric solids: miter-joined edges (stroke-linejoin="miter")
 *    with subtle secondary face shading (fill="currentColor" fill-opacity="0.18").
 *  - UI navigation, charts, schematics & system verbs: uniform 1.75px optical
 *    stroke (fill="none", stroke-linecap="round", stroke-linejoin="round").
 *
 * Zero external CDN dependencies. Pure inline SVG string catalog + zero-parser
 * DOM element builder.
 */

(function (root, factory) {
  const instance = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = instance;
  }
  if (typeof root !== 'undefined') {
    root.OmniIcons = instance;
  }
  if (typeof window !== 'undefined') {
    window.OmniIcons = instance;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SVG_ATTRS =
    'xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="icon-svg" aria-hidden="true" focusable="false"';
  const CAD_ATTRS =
    'xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="miter" class="icon-svg" aria-hidden="true" focusable="false"';

  const SVG_TAG_RE = /^<svg\s+([^>]*)>([\s\S]*)<\/svg>$/;
  const CHILD_TAG_RE = /<(path|circle|rect|line|polygon|polyline|ellipse)\b([^>]*)\/?>/g;
  const ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*=\s*"([^"]*)"/g;

  const ICONS = Object.freeze({
    // ----------------------------------------------------
    // Engineering Studios
    // ----------------------------------------------------
    studioConsumer: `<svg ${CAD_ATTRS}><path d="M7 2.5h10l2 2v15l-2 2H7l-2-2v-15l2-2z" stroke-linejoin="miter"/><rect x="7.5" y="5" width="5.5" height="5.5" rx="1" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><circle cx="10.25" cy="7.75" r="1.25"/><line x1="9.5" y1="18.5" x2="14.5" y2="18.5"/></svg>`,
    studioEda: `<svg ${SVG_ATTRS}><rect x="5.5" y="5.5" width="13" height="13" rx="1.5"/><rect x="9" y="9" width="6" height="6" rx="0.5"/><circle cx="7.5" cy="7.5" r="0.5"/><line x1="9.5" y1="2.5" x2="9.5" y2="5.5"/><line x1="14.5" y1="2.5" x2="14.5" y2="5.5"/><line x1="9.5" y1="18.5" x2="9.5" y2="21.5"/><line x1="14.5" y1="18.5" x2="14.5" y2="21.5"/><line x1="18.5" y1="9.5" x2="21.5" y2="9.5"/><line x1="18.5" y1="14.5" x2="21.5" y2="14.5"/><line x1="2.5" y1="9.5" x2="5.5" y2="9.5"/><line x1="2.5" y1="14.5" x2="5.5" y2="14.5"/></svg>`,
    studioAerospace: `<svg ${CAD_ATTRS}><path d="M12 2.5l3.5 8 3 5H5.5l3-5 3.5-8z" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M9.5 15.5l-1 4h7l-1-4" stroke-linejoin="miter"/><line x1="12" y1="7" x2="12" y2="12.5"/><path d="M3.5 11.5C2.5 16 7 21 14 21"/></svg>`,
    studioPlant: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="6" height="15" rx="3"/><rect x="14" y="8" width="6" height="11" rx="2"/><path d="M7 4V2.5h10V8"/><path d="M4 9h6M4 14h6M10 13h10M2.5 19h19"/></svg>`,
    studioSimulink: `<svg ${SVG_ATTRS}><circle cx="5" cy="9" r="2.5"/><rect x="11" y="5" width="9.5" height="8" rx="1"/><polyline points="14.5 7 17.5 9 14.5 11"/><path d="M7.5 9H11M20.5 9H22M16 13v5.5H5v-7"/><polyline points="4 13.5 5 11.5 6 13.5"/></svg>`,
    studioCad: `<svg ${CAD_ATTRS}><path d="M12 5.5l6 3.5v6.5L12 19l-6-3.5V9l6-3.5z" stroke-linejoin="miter"/><polygon points="12 12.5 18 9 18 15.5 12 19" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M6 9l6 3.5L18 9M12 12.5V19" stroke-linejoin="miter"/><path d="M12 5.5V2.25M10.5 3.75L12 2.25l1.5 1.5" stroke-linejoin="miter"/><path d="M6 15.5l-3 2M3 15.25v2.25h2.25" stroke-linejoin="miter"/><path d="M18 15.5l3 2M18.75 17.5H21v-2.25" stroke-linejoin="miter"/></svg>`,

    // ----------------------------------------------------
    // Viewport Display & Render Style
    // ----------------------------------------------------
    solid: `<svg ${CAD_ATTRS}><circle cx="12" cy="12" r="8.5" stroke-linejoin="miter"/><path d="M17.5 5.5A8.5 8.5 0 0 1 5.5 17.5C9.5 19 16.5 15.5 17.5 5.5z" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M7.5 9a4.5 4.5 0 0 1 3.5-3.5"/></svg>`,
    wireframe: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a4.5 8.5 0 0 0 0 17a4.5 8.5 0 0 0 0-17z"/><line x1="3.5" y1="12" x2="20.5" y2="12"/><line x1="5" y1="8" x2="19" y2="8"/><line x1="5" y1="16" x2="19" y2="16"/></svg>`,
    xray: `<svg ${SVG_ATTRS}><rect x="3.5" y="7.5" width="10.5" height="10.5" rx="1"/><rect x="10" y="3.5" width="10.5" height="10.5" rx="1" stroke-dasharray="2.5 2"/><circle cx="12" cy="11" r="1.5"/></svg>`,
    fea: `<svg ${SVG_ATTRS}><path d="M3 3.5v17h18"/><path d="M5 17.5c2-5.5 5-9.5 14-11.5"/><path d="M8.5 17.5c1.5-3.5 4-6.5 10.5-8" stroke-dasharray="2.5 2"/><circle cx="13" cy="9.5" r="1.5"/></svg>`,
    clip: `<svg ${CAD_ATTRS}><path d="M4 5h8v14H4z" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><rect x="12" y="5" width="8" height="14" stroke-dasharray="2.5 2" stroke-linejoin="miter"/><line x1="12" y1="2.5" x2="12" y2="21.5" stroke-linejoin="miter"/><line x1="6" y1="9" x2="10" y2="13"/><line x1="6" y1="13" x2="9" y2="16"/></svg>`,
    caliper: `<svg ${SVG_ATTRS}><path d="M3 5.5h18v4H3z"/><path d="M3 9.5v6.5l2 2h1V9.5"/><path d="M14 9.5v6.5l2 2h1V9.5"/><line x1="7.5" y1="5.5" x2="7.5" y2="7.5"/><line x1="11.5" y1="5.5" x2="11.5" y2="8"/><line x1="15.5" y1="5.5" x2="15.5" y2="7.5"/><line x1="19" y1="5.5" x2="19" y2="8"/></svg>`,

    // ----------------------------------------------------
    // Camera Orientation
    // ----------------------------------------------------
    camIso: `<svg ${SVG_ATTRS}><path d="M3 7V4h3M18 4h3v3M3 17v3h3M18 20h3v-3"/><path d="M12 6.5l5.5 3v5L12 17.5l-5.5-3v-5L12 6.5z"/><path d="M6.5 9.5L12 12.5l5.5-3M12 12.5v5"/></svg>`,
    camTop: `<svg ${SVG_ATTRS}><polygon points="12 8.5 20 12.5 12 16.5 4 12.5"/><line x1="9" y1="12.5" x2="15" y2="12.5"/><path d="M4 12.5v4.5l8 4 8-4v-4.5"/><path d="M12 2.5v4.5M9.5 4.5L12 7l2.5-2.5"/></svg>`,
    camFront: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="16" height="16" rx="1.5"/><rect x="8" y="8" width="8" height="8" rx="1"/><line x1="2" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22" y2="12"/></svg>`,
    camReset: `<svg ${SVG_ATTRS}><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><polyline points="3.5 4.5 3.5 8.5 7.5 8.5"/><circle cx="12" cy="12" r="2"/></svg>`,

    // ----------------------------------------------------
    // CAD & Geometric Tools
    // ----------------------------------------------------
    sketcher: `<svg ${SVG_ATTRS}><rect x="3.5" y="9.5" width="11" height="11" rx="0.5"/><circle cx="3.5" cy="9.5" r="1.4"/><circle cx="14.5" cy="20.5" r="1.4"/><path d="M13 11l6-6a1.5 1.5 0 0 1 2 2l-6 6-2.5.5.5-2.5z"/></svg>`,
    fillet: `<svg ${CAD_ATTRS}><path d="M4 20V4h6.5A9.5 9.5 0 0 1 20 13.5V20H4z" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M14 4h6v6" stroke-dasharray="2 2" stroke-linejoin="miter"/><circle cx="10.5" cy="13.5" r="1.2"/></svg>`,
    chamfer: `<svg ${CAD_ATTRS}><path d="M4 20V4h9l7 7v9H4z" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M15 4h5v5" stroke-dasharray="2 2" stroke-linejoin="miter"/><line x1="13" y1="4" x2="20" y2="11" stroke-linejoin="miter"/></svg>`,
    extrude: `<svg ${CAD_ATTRS}><polygon points="4 16 12 12 20 16 12 20" stroke-linejoin="miter"/><polygon points="12 12 20 8 20 16 12 20" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><polygon points="4 8 12 4 20 8 12 12" stroke-linejoin="miter"/><path d="M4 8v8M20 8v8M12 12v8M12 2v4" stroke-linejoin="miter"/></svg>`,
    revolve: `<svg ${CAD_ATTRS}><line x1="12" y1="2.5" x2="12" y2="21.5" stroke-dasharray="2.5 2"/><rect x="14.5" y="7" width="4.5" height="9" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M16 4.5a7.5 3.5 0 1 0 3 5.5" stroke-linejoin="miter"/><polyline points="7 5.5 4.5 7 7 8.5" stroke-linejoin="miter"/></svg>`,
    shell: `<svg ${CAD_ATTRS}><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" stroke-linejoin="miter"/><polygon points="12 12 20 7.5 20 16.5 12 21" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><polygon points="12 5 16.5 7.5 12 10 7.5 7.5" stroke-linejoin="miter"/><path d="M4 7.5L12 12l8-4.5M12 12v9" stroke-linejoin="miter"/></svg>`,
    hole: `<svg ${CAD_ATTRS}><polygon points="3 8 12 3.5 21 8 12 12.5" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><ellipse cx="12" cy="8" rx="3.5" ry="1.8" stroke-linejoin="miter"/><path d="M8.5 8v7.5a3.5 1.8 0 0 0 7 0V8M3 8v6.5l9 4.5 9-4.5V8" stroke-linejoin="miter"/></svg>`,
    assembly: `<svg ${CAD_ATTRS}><polygon points="8 3 14 6.5 8 10 2 6.5" stroke-linejoin="miter"/><path d="M2 6.5v6.5l6 3.5V10M14 6.5v3" stroke-linejoin="miter"/><polygon points="16 9 22 12.5 16 16 10 12.5" stroke-linejoin="miter"/><polygon points="16 16 22 12.5 22 18.5 16 22" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M10 12.5v6l6 3.5" stroke-linejoin="miter"/></svg>`,
    partSolid: `<svg ${CAD_ATTRS}><path d="M4 8.5L12 4l8 4.5v4l-4 2.25v4.25L12 21.25 4 16.75V8.5z" stroke-linejoin="miter"/><polygon points="12 13 20 8.5 20 12.5 16 14.75 16 19 12 21.25" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M4 8.5L12 13l8-4.5M12 13v8.25" stroke-linejoin="miter"/></svg>`,
    fastener: `<svg ${CAD_ATTRS}><polygon points="5.5 3.5 18.5 3.5 20 7 4 7" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M9 7v12l3 2 3-2V7M9 10.5l6-1M9 14l6-1M9 17.5l6-1" stroke-linejoin="miter"/></svg>`,
    bearing: `<svg ${CAD_ATTRS}><circle cx="12" cy="12" r="9.5" stroke-linejoin="miter"/><circle cx="12" cy="12" r="4" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><circle cx="12" cy="5.25" r="1.3"/><circle cx="12" cy="18.75" r="1.3"/><circle cx="5.25" cy="12" r="1.3"/><circle cx="18.75" cy="12" r="1.3"/></svg>`,
    drawing2d: `<svg ${SVG_ATTRS}><rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 15h18M12 15v6"/><rect x="5.5" y="6" width="5" height="6"/><circle cx="16.5" cy="9" r="2.5"/></svg>`,
    sheetMetal: `<svg ${CAD_ATTRS}><polygon points="3 16 11 12 21 16 13 20" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M3 16V6l8-3v9L3 16z" stroke-linejoin="miter"/><line x1="6" y1="14.5" x2="11" y2="12" stroke-dasharray="2 2"/></svg>`,
    gdt: `<svg ${SVG_ATTRS}><rect x="2.5" y="7" width="19" height="10" rx="1"/><path d="M9.5 7v10M15.5 7v10"/><circle cx="6" cy="12" r="2"/><line x1="6" y1="8.5" x2="6" y2="15.5"/><line x1="2.5" y1="12" x2="9.5" y2="12"/><circle cx="12.5" cy="12" r="1.5"/><line x1="18.5" y1="9.5" x2="18.5" y2="14.5"/></svg>`,
    autoHeal: `<svg ${SVG_ATTRS}><path d="M4 12V7a2 2 0 0 1 2-2h5"/><path d="M20 12v5a2 2 0 0 1-2 2h-5"/><path d="M12 3l1.3 3.2L16.5 7.5l-3.2 1.3L12 12l-1.3-3.2L7.5 7.5l3.2-1.3L12 3z"/><path d="M6 17l3-3M9 19l3-3"/></svg>`,
    cadDiff: `<svg ${SVG_ATTRS}><rect x="3" y="3" width="11" height="11" rx="1"/><rect x="10" y="10" width="11" height="11" rx="1" stroke-dasharray="2.5 2"/><path d="M7 17l3 3M17 7l-3-3"/></svg>`,

    // ----------------------------------------------------
    // CAE, CFD, Materials & Simulation
    // ----------------------------------------------------
    mesher: `<svg ${SVG_ATTRS}><polygon points="12 2.5 21.5 12 12 21.5 2.5 12"/><path d="M12 2.5v19M2.5 12h19M7.25 7.25l9.5 9.5M16.75 7.25l-9.5 9.5"/></svg>`,
    cfd: `<svg ${SVG_ATTRS}><path d="M3 7h12a3.5 3.5 0 1 0-3.5-3.5M3 12h16M3 17h10a3 3 0 1 1-3 3"/></svg>`,
    bode: `<svg ${SVG_ATTRS}><path d="M3 3v18h18"/><path d="M5 7h5l8 9"/><circle cx="10" cy="7" r="1.5"/></svg>`,
    fmi: `<svg ${SVG_ATTRS}><polyline points="16 3 20 7 16 11"/><path d="M4 11V9a2 2 0 0 1 2-2h14"/><polyline points="8 21 4 17 8 13"/><path d="M20 13v2a2 2 0 0 1-2 2H4"/></svg>`,
    materialsLab: `<svg ${CAD_ATTRS}><path d="M12 3l7 4v10l-7 4-7-4V7l7-4z" stroke-linejoin="miter"/><path d="M5 7l7 4 7-4M12 11v10" stroke-linejoin="miter"/><circle cx="12" cy="12" r="2.2" fill="currentColor" fill-opacity="0.18"/><circle cx="12" cy="3" r="1.2"/><circle cx="5" cy="7" r="1.2"/><circle cx="19" cy="7" r="1.2"/><circle cx="12" cy="21" r="1.2"/></svg>`,
    beaker: `<svg ${SVG_ATTRS}><path d="M9 3h6M10 3v5l-5.5 9.5A2 2 0 0 0 6.2 20.5h11.6a2 2 0 0 0 1.7-3L14 8V3"/><path d="M6.8 14.5h10.4"/><line x1="12" y1="10.5" x2="14" y2="10.5"/><line x1="11" y1="17.5" x2="13" y2="17.5"/></svg>`,

    // ----------------------------------------------------
    // EDA & Semiconductor
    // ----------------------------------------------------
    verilog: `<svg ${SVG_ATTRS}><path d="M8 6L3 12l5 6M16 6l5 6-5 6M13.5 5l-3 14"/></svg>`,
    oscilloscope: `<svg ${SVG_ATTRS}><rect x="2.5" y="3.5" width="19" height="14" rx="2"/><polyline points="4.5 11 7.5 11 9.5 6.5 12.5 15 15 9 17 11 19.5 11"/><path d="M8 20.5h8M12 17.5v3"/></svg>`,
    gerber: `<svg ${SVG_ATTRS}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="7.5" cy="7.5" r="1.5"/><circle cx="16.5" cy="16.5" r="1.5"/><circle cx="16.5" cy="7.5" r="1.5"/><path d="M9 7.5h3l4.5 4.5v3M7.5 9v5.5l3 3h4.5"/></svg>`,

    // ----------------------------------------------------
    // Optics & Photonics
    // ----------------------------------------------------
    optics: `<svg ${SVG_ATTRS}><path d="M12 3c2.5 4.5 2.5 13.5 0 18-2.5-4.5-2.5-13.5 0-18z"/><path d="M3 8h7l9 4-9 4H3M3 12h16"/></svg>`,
    dlsOpt: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg>`,

    // ----------------------------------------------------
    // Plant, Piping & Pressure Vessels
    // ----------------------------------------------------
    flowsheet: `<svg ${SVG_ATTRS}><rect x="2.5" y="6" width="6" height="12" rx="1"/><rect x="15.5" y="6" width="6" height="12" rx="1"/><path d="M8.5 10h7M13 7.5L15.5 10 13 12.5M8.5 15h7"/></svg>`,
    asme: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="11" height="16" rx="5.5"/><path d="M4 9h11M4 15h11"/><circle cx="17.5" cy="16.5" r="4"/><polyline points="15.8 16.5 17 17.7 19.3 15.3"/></svg>`,

    // ----------------------------------------------------
    // PDM, eBOM & Containers
    // ----------------------------------------------------
    ebom: `<svg ${SVG_ATTRS}><path d="M9 6h12M9 12h12M9 18h12M3.5 6h2M3.5 12h2M3.5 18h2M4.5 6v12"/></svg>`,
    step: `<svg ${SVG_ATTRS}><path d="M14 2.5H6a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8.5L14 2.5z"/><polyline points="14 2.5 14 8.5 20 8.5"/><path d="M8.5 14.5l3.5-2 3.5 2v3l-3.5 2-3.5-2v-3z"/></svg>`,
    archive: `<svg ${SVG_ATTRS}><rect x="2.5" y="4" width="19" height="4.5" rx="1"/><path d="M4 8.5v10a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-10M10 13h4"/></svg>`,
    cloudHpc: `<svg ${SVG_ATTRS}><path d="M17.5 18.5H7a4.5 4.5 0 0 1-.8-8.9A5.5 5.5 0 0 1 17 8.5a4 4 0 0 1 .5 10z"/><line x1="9" y1="14" x2="9" y2="14.01"/><line x1="12" y1="14" x2="12" y2="14.01"/><line x1="15" y1="14" x2="15" y2="14.01"/></svg>`,
    auditReport: `<svg ${SVG_ATTRS}><path d="M14 2.5H6a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8.5L14 2.5z"/><polyline points="14 2.5 14 8.5 20 8.5"/><polyline points="9 15 11 17 15.5 12.5"/></svg>`,
    wizards: `<svg ${SVG_ATTRS}><path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8L10 3z"/><path d="M18.5 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z"/></svg>`,

    // ----------------------------------------------------
    // General System, Navigation & Docking Controls
    // ----------------------------------------------------
    search: `<svg ${SVG_ATTRS}><circle cx="10.5" cy="10.5" r="7"/><line x1="20.5" y1="20.5" x2="15.5" y2="15.5"/></svg>`,
    themeDark: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="8.5"/><line x1="12" y1="3.5" x2="12" y2="20.5"/><line x1="12" y1="8.5" x2="17" y2="5.2"/><line x1="12" y1="12.5" x2="20" y2="8"/><line x1="12" y1="16.5" x2="20.2" y2="12"/></svg>`,
    themeLight: `<svg ${SVG_ATTRS}><path d="M4 17h16M7 20h10M12 4v2.5M5.6 7.6l1.8 1.8M18.4 7.6l-1.8 1.8M7 14a5 5 0 0 1 10 0"/></svg>`,
    undo: `<svg ${SVG_ATTRS}><path d="M4 8h6M4 8l3-3M4 8l3 3"/><path d="M4 8h9a6 6 0 1 1 0 12H8"/></svg>`,
    redo: `<svg ${SVG_ATTRS}><path d="M20 8h-6M20 8l-3-3M20 8l-3 3"/><path d="M20 8h-9a6 6 0 1 0 0 12h5"/></svg>`,
    chevronDown: `<svg ${SVG_ATTRS}><polyline points="6 9 12 15 18 9"/></svg>`,
    chevronUp: `<svg ${SVG_ATTRS}><polyline points="6 15 12 9 18 15"/></svg>`,
    chevronLeft: `<svg ${SVG_ATTRS}><polyline points="15 6 9 12 15 18"/></svg>`,
    chevronRight: `<svg ${SVG_ATTRS}><polyline points="9 6 15 12 9 18"/></svg>`,
    close: `<svg ${SVG_ATTRS}><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`,
    terminal: `<svg ${SVG_ATTRS}><rect x="3" y="4" width="18" height="16" rx="2"/><polyline points="7 10 10 13 7 16"/><line x1="12" y1="16" x2="17" y2="16"/></svg>`,
    aiRobot: `<svg ${SVG_ATTRS}><rect x="4" y="8" width="16" height="11" rx="2"/><path d="M12 4v4"/><circle cx="12" cy="3" r="1"/><circle cx="9" cy="13.5" r="1"/><circle cx="15" cy="13.5" r="1"/><line x1="9" y1="16.5" x2="15" y2="16.5"/></svg>`,
    play: `<svg ${SVG_ATTRS}><polygon points="6 4 19 12 6 20 6 4"/></svg>`,
    pause: `<svg ${SVG_ATTRS}><rect x="6" y="4" width="4" height="16" rx="0.5"/><rect x="14" y="4" width="4" height="16" rx="0.5"/></svg>`,
    stepBackward: `<svg ${SVG_ATTRS}><polygon points="18 5 9 12 18 19 18 5"/><line x1="6" y1="5" x2="6" y2="19"/></svg>`,
    gear: `<svg ${CAD_ATTRS}><path d="M18.5 10L21.5 10.5v3L18.5 14l-.5 1.5 1.5 2-2 2-2-1.5-1.5.5-.5 3h-3l-.5-3-1.5-.5-2 1.5-2-2 1.5-2-.5-1.5-3-.5v-3l3-.5.5-1.5-1.5-2 2-2 2 1.5 1.5-.5.5-3h3l.5 3 1.5.5 2-1.5 2 2-1.5 2zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z" fill="currentColor" fill-opacity="0.18" fill-rule="evenodd" stroke-linejoin="miter"/></svg>`,
    shieldCheck: `<svg ${SVG_ATTRS}><path d="M12 2.5L4.5 5.5v6c0 5 3.3 8.8 7.5 10 4.2-1.2 7.5-5 7.5-10v-6L12 2.5z"/><polyline points="8.5 12 11 14.5 15.5 9.5"/></svg>`,
    fileDoc: `<svg ${SVG_ATTRS}><path d="M14 2.5H6a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8.5L14 2.5z"/><polyline points="14 2.5 14 8.5 20 8.5"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`,
    check: `<svg ${SVG_ATTRS}><polyline points="4.5 12.5 9.5 17.5 19.5 6.5"/></svg>`,
    bolt: `<svg ${SVG_ATTRS}><polygon points="13 2.5 4.5 13 11.5 13 10.5 21.5 19.5 11 12.5 11 13 2.5"/></svg>`,
    flame: `<svg ${SVG_ATTRS}><path d="M12 2.5c2.5 3.2 5.5 5.6 5.5 10a5.5 5.5 0 1 1-11 0c0-2.1 1-4.1 2.2-5.5.4 1.6 1.5 2.5 2.5 2.5-.4-2.2.2-4.6.8-7z"/></svg>`,
    cube: `<svg ${CAD_ATTRS}><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" stroke-linejoin="miter"/><polygon points="12 12 20 7.5 20 16.5 12 21" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M4 7.5L12 12l8-4.5M12 12v9" stroke-linejoin="miter"/></svg>`,
    printer: `<svg ${SVG_ATTRS}><path d="M6.5 9V3h11v6"/><path d="M6.5 17H4.5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="6.5" y="14" width="11" height="7" rx="0.5"/><circle cx="17" cy="11.5" r="0.8"/></svg>`,
    maximize: `<svg ${SVG_ATTRS}><polyline points="15 3.5 20.5 3.5 20.5 9"/><polyline points="9 20.5 3.5 20.5 3.5 15"/><line x1="20.5" y1="3.5" x2="14" y2="10"/><line x1="3.5" y1="20.5" x2="10" y2="14"/></svg>`,
    minimize: `<svg ${SVG_ATTRS}><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="20.5" y2="3.5"/><line x1="3.5" y1="20.5" x2="10" y2="14"/></svg>`,

    // ----------------------------------------------------
    // Extended Studio & Hardware Domain Symbols
    // ----------------------------------------------------
    smartphone: `<svg ${SVG_ATTRS}><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><line x1="10" y1="5.5" x2="14" y2="5.5"/><line x1="10" y1="18.5" x2="14" y2="18.5"/></svg>`,
    cameraLens: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="2"/><path d="M9.5 4.5l1.5 2M14.5 19.5l-1.5-2"/></svg>`,
    lensElement: `<svg ${SVG_ATTRS}><path d="M7.5 3.5h9c-2.8 4.5-2.8 12.5 0 17h-9c3.2-4.5 3.2-12.5 0-17z"/><line x1="3" y1="12" x2="21" y2="12" stroke-dasharray="2 2"/></svg>`,
    aperture: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><line x1="14.2" y1="8.2" x2="19.5" y2="17"/><line x1="9.8" y1="8.2" x2="20.5" y2="8.2"/><line x1="7.5" y1="12" x2="12.8" y2="3.2"/><line x1="9.8" y1="15.8" x2="4.5" y2="7"/><line x1="14.2" y1="15.8" x2="3.5" y2="15.8"/><line x1="16.5" y1="12" x2="11.2" y2="20.8"/></svg>`,
    dropTest: `<svg ${SVG_ATTRS}><rect x="8.5" y="3" width="7" height="5" rx="1"/><path d="M12 8v7.5M9.5 13l2.5 2.5 2.5-2.5M4 19.5h16M6 17l-2-1.5M18 17l2-1.5"/></svg>`,
    thermalCht: `<svg ${SVG_ATTRS}><path d="M10 14.3V4.5a2 2 0 1 1 4 0v9.8a3.8 3.8 0 1 1-4 0z"/><line x1="12" y1="11" x2="12" y2="16"/><circle cx="12" cy="17.5" r="1.2"/><path d="M17.5 6.5h2.5M17.5 10h2.5"/></svg>`,
    drcCheck: `<svg ${SVG_ATTRS}><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h6V3M13 14.5l2 2 4-4.5M7 15h3"/></svg>`,
    drone: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="2.5"/><path d="M6.5 6.5l3.7 3.7M17.5 6.5l-3.7 3.7M6.5 17.5l3.7-3.7M17.5 17.5l-3.7-3.7"/><circle cx="5.5" cy="5.5" r="2.5"/><circle cx="18.5" cy="5.5" r="2.5"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`,
    piping: `<svg ${SVG_ATTRS}><path d="M3 7h5.5v4h7V7H21M3 16h5.5v-3h7v3H21M5 5v4M5 14v4M19 5v4M19 14v4"/></svg>`,
    distillation: `<svg ${SVG_ATTRS}><rect x="8" y="3.5" width="8" height="17" rx="4"/><path d="M8 8h8M8 12h8M8 16h8M16 6.5h4.5v3M3.5 17.5H8"/></svg>`,
    simulink: `<svg ${SVG_ATTRS}><rect x="2.5" y="4" width="6.5" height="6" rx="1"/><rect x="15" y="14" width="6.5" height="6" rx="1"/><path d="M9 7h6.5a2.5 2.5 0 0 1 2.5 2.5V14"/><polyline points="16 12 18 14 20 12"/></svg>`,
    pcbStack: `<svg ${SVG_ATTRS}><rect x="3" y="4" width="18" height="3" rx="0.8"/><rect x="3" y="10.5" width="18" height="3" rx="0.8"/><rect x="3" y="17" width="18" height="3" rx="0.8"/><line x1="7" y1="7" x2="7" y2="10.5"/><line x1="17" y1="13.5" x2="17" y2="17"/></svg>`,
    spotDiagram: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><line x1="12" y1="3" x2="12" y2="5.5"/><line x1="12" y1="18.5" x2="12" y2="21"/><line x1="3" y1="12" x2="5.5" y2="12"/><line x1="18.5" y1="12" x2="21" y2="12"/><circle cx="12" cy="12" r="1.2"/><circle cx="9.5" cy="10.5" r="0.8"/><circle cx="14.5" cy="13.5" r="0.8"/><circle cx="13.5" cy="9.5" r="0.8"/><circle cx="10.5" cy="14.5" r="0.8"/></svg>`,
    mtfCurve: `<svg ${SVG_ATTRS}><path d="M3 3v18h18"/><path d="M3 5c5 0 9 7 17 15"/><path d="M3 5c7 0 11 4 17 10" stroke-dasharray="2.5 2"/></svg>`,
    refresh: `<svg ${SVG_ATTRS}><path d="M20.5 4.5v5h-5"/><path d="M3.5 19.5v-5h5"/><path d="M5.2 9A8 8 0 0 1 19 6.5l1.5 3M18.8 15A8 8 0 0 1 5 17.5l-1.5-3"/></svg>`,
    tree: `<svg ${SVG_ATTRS}><circle cx="6" cy="5.5" r="2.5"/><circle cx="18" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M6 8v10.5h9.5M6 12h9.5"/></svg>`,
    themeSun: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>`,
    themeMoon: `<svg ${SVG_ATTRS}><path d="M19.5 13.5A8 8 0 0 1 10.5 4.5a8 8 0 1 0 9 9z"/><path d="M17 4.5v3M15.5 6h3"/></svg>`,

    // ----------------------------------------------------
    // Production Experimental Workflow & UI Icons
    // ----------------------------------------------------
    checkCircle: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><polyline points="8.5 12.5 11 15 16 9.5"/></svg>`,
    circuit: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6" rx="0.5"/><path d="M4 9h5M15 9h5M4 15h5M15 15h5M9 4v5M9 15v5M15 4v5M15 15v5"/></svg>`,
    cfdStreamlines: `<svg ${SVG_ATTRS}><path d="M3 6h11.5a3.5 3.5 0 0 1 0 7H7.5a2 2 0 0 0 0 4H21"/><line x1="3" y1="10" x2="9.5" y2="10"/><line x1="3" y1="14" x2="6" y2="14"/><polyline points="18.5 14.5 21 17 18.5 19.5"/></svg>`,
    flowChart: `<svg ${SVG_ATTRS}><rect x="3" y="3" width="6.5" height="5" rx="1"/><rect x="14.5" y="3" width="6.5" height="5" rx="1"/><rect x="8.75" y="16" width="6.5" height="5" rx="1"/><path d="M6.25 8v3.5h11.5V8M12 11.5V16"/></svg>`,
    solidExtrude: `<svg ${CAD_ATTRS}><polygon points="3 16 12 11.5 21 16 12 20.5" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M8 14V7.5l4-2 4 2V14" stroke-linejoin="miter"/><path d="M8 7.5l4 2 4-2M12 9.5v5M12 2.5v3" stroke-linejoin="miter"/></svg>`,
    link: `<svg ${SVG_ATTRS}><path d="M10 13.5a4.5 4.5 0 0 0 6.8.4l2.5-2.5a4.5 4.5 0 0 0-6.4-6.4L11.5 6.4"/><path d="M14 10.5a4.5 4.5 0 0 0-6.8-.4L4.7 12.6a4.5 4.5 0 0 0 6.4 6.4l1.4-1.4"/></svg>`,

    // ----------------------------------------------------
    // CAD Feature Modeling & CAM Icons
    // ----------------------------------------------------
    cadExtrude: `<svg ${CAD_ATTRS}><polygon points="12 3 19.5 7 12 11 4.5 7" stroke-linejoin="miter"/><polygon points="12 11 19.5 7 19.5 16 12 20" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M4.5 7v9l7.5 4M12 11v9M12 5.5v3.5M10 7l2-2 2 2" stroke-linejoin="miter"/></svg>`,
    cadRevolve: `<svg ${CAD_ATTRS}><line x1="12" y1="2.5" x2="12" y2="21.5" stroke-dasharray="2.5 2"/><rect x="12" y="7.5" width="6" height="9" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M19.5 6.5a8 3.5 0 1 0 0 11M6.5 9.5L4 12l2.5 2.5" stroke-linejoin="miter"/></svg>`,
    cadSweep: `<svg ${CAD_ATTRS}><path d="M4.5 18.5c3.5-1 5.5-4.5 5.5-8.5s2-5.5 5.5-5.5h.5" stroke-linejoin="miter"/><circle cx="4.5" cy="18.5" r="2.2"/><rect x="16" y="2.5" width="5.5" height="5.5" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/></svg>`,
    cadLoft: `<svg ${CAD_ATTRS}><polygon points="7 3.5 17 3.5 15 9.5 9 9.5" stroke-linejoin="miter"/><polygon points="9 9.5 15 9.5 19.5 20.5 4.5 20.5" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M7 3.5L4.5 20.5M17 3.5L19.5 20.5" stroke-linejoin="miter"/></svg>`,
    cadShell: `<svg ${CAD_ATTRS}><path d="M3.5 3.5h17v17h-17zM7.5 7.5h9v9h-9z" fill="currentColor" fill-opacity="0.18" fill-rule="evenodd" stroke-linejoin="miter"/></svg>`,
    cadPattern: `<svg ${CAD_ATTRS}><rect x="3.5" y="3.5" width="7" height="7" stroke-linejoin="miter"/><rect x="13.5" y="3.5" width="7" height="7" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><rect x="3.5" y="13.5" width="7" height="7" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><rect x="13.5" y="13.5" width="7" height="7" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/></svg>`,
    cadMirror: `<svg ${CAD_ATTRS}><line x1="12" y1="2.5" x2="12" y2="21.5" stroke-dasharray="2.5 2"/><polygon points="9 5.5 3 12 9 18.5" stroke-linejoin="miter"/><polygon points="15 5.5 21 12 15 18.5" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/></svg>`,
    cadHole: `<svg ${CAD_ATTRS}><circle cx="12" cy="12" r="8.5" stroke-linejoin="miter"/><circle cx="12" cy="12" r="4" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" stroke-linejoin="miter"/></svg>`,
    camGcode: `<svg ${CAD_ATTRS}><path d="M12 2.5v4M9 6.5h6v4l-3 3-3-3v-4z" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M4 17.5h16M4 20.5h16M6 17.5l2-2h8l2 2" stroke-linejoin="miter"/></svg>`,
    gizmo3d: `<svg ${SVG_ATTRS}><circle cx="12" cy="13" r="2"/><path d="M12 11V3M10 5l2-2 2 2"/><path d="M14 13h7M19 11l2 2-2 2"/><path d="M10.5 14.5L5 19.5M5 17v2.5h2.5"/></svg>`,
    contextMenu: `<svg ${SVG_ATTRS}><rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M8 8h8M8 12h6M8 16h4"/></svg>`,
    historyStack: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="16" height="4.5" rx="1"/><rect x="4" y="10.5" width="16" height="4.5" rx="1"/><path d="M4 18.5h10M17 17.5l2 2 2-2"/></svg>`,
    cursor: `<svg ${SVG_ATTRS}><path d="M4.5 3.5l5.5 17 2.5-6 6-2.5-14-8.5z"/></svg>`,
    plus: `<svg ${SVG_ATTRS}><line x1="12" y1="4.5" x2="12" y2="19.5"/><line x1="4.5" y1="12" x2="19.5" y2="12"/></svg>`,
    trash: `<svg ${SVG_ATTRS}><path d="M4 6h16M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 6v13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V6"/><line x1="10" y1="10.5" x2="10" y2="16.5"/><line x1="14" y1="10.5" x2="14" y2="16.5"/></svg>`,
    chartLine: `<svg ${SVG_ATTRS}><path d="M3 3.5v17h18"/><polyline points="6.5 16 10.5 11.5 14 14.5 19.5 7.5"/></svg>`,
    designSystem: `<svg ${SVG_ATTRS}><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><circle cx="17" cy="17" r="4"/></svg>`,
    anatomyCard: `<svg ${SVG_ATTRS}><rect x="3" y="3.5" width="18" height="17" rx="2"/><path d="M3 9h18M9.5 9v11.5"/><line x1="12.5" y1="13" x2="17.5" y2="13"/><line x1="12.5" y1="16.5" x2="16" y2="16.5"/></svg>`,
    rocket: `<svg ${SVG_ATTRS}><path d="M12 2.5c3.5 3 4.5 7.5 4.5 11.5l-4.5 2.5-4.5-2.5C7.5 10 8.5 5.5 12 2.5z"/><path d="M7.5 12.5l-3 3v3l3-1.5M16.5 12.5l3 3v3l-3-1.5M10 18.5l2 3 2-3"/><circle cx="12" cy="9.5" r="1.5"/></svg>`,
    spaceEngine: `<svg ${SVG_ATTRS}><path d="M8.5 3h7l1 4h-9l1-4zM7.5 7l-3 10.5h15L16.5 7M6.5 17.5c0 2 2.5 3.5 5.5 3.5s5.5-1.5 5.5-3.5"/><line x1="8.5" y1="11.5" x2="15.5" y2="11.5"/></svg>`,
    shield: `<svg ${SVG_ATTRS}><path d="M12 2.5L4.5 5.5v6c0 5 3.3 8.8 7.5 10 4.2-1.2 7.5-5 7.5-10v-6L12 2.5z"/></svg>`,
    info: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><line x1="12" y1="11.5" x2="12" y2="16.5"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
    satellite: `<svg ${SVG_ATTRS}><polygon points="12 8 16 12 12 16 8 12"/><polygon points="3.5 8.5 7 5 10 8 6.5 11.5"/><polygon points="14 16 17.5 12.5 20.5 15.5 17 19"/><path d="M8.5 18.5a5 5 0 0 1-3-3M6.5 21a8 8 0 0 1-3.5-3.5"/></svg>`,
    download: `<svg ${SVG_ATTRS}><path d="M4 16.5v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/><polyline points="7.5 11.5 12 16 16.5 11.5"/><line x1="12" y1="3.5" x2="12" y2="16"/></svg>`,

    // ----------------------------------------------------
    // Workstation Menus, Workbench & Chrome
    // ----------------------------------------------------
    menuFolder: `<svg ${SVG_ATTRS}><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2H19.5A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-11z"/></svg>`,
    menuEdit: `<svg ${SVG_ATTRS}><path d="M15.5 4.5l4 4L9 19H5v-4L15.5 4.5z"/><line x1="13" y1="7" x2="17" y2="11"/><line x1="4" y1="21" x2="20" y2="21"/></svg>`,
    menuView: `<svg ${SVG_ATTRS}><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><circle cx="12" cy="14.5" r="2"/></svg>`,
    menuInsert: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="16" height="16" rx="2"/><line x1="12" y1="8.5" x2="12" y2="15.5"/><line x1="8.5" y1="12" x2="15.5" y2="12"/></svg>`,
    menuTools: `<svg ${SVG_ATTRS}><path d="M14.5 4.5l5 5-9.5 9.5a2 2 0 0 1-2.8 0l-2.2-2.2a2 2 0 0 1 0-2.8l9.5-9.5z"/><line x1="12" y1="7" x2="17" y2="12"/><line x1="7" y1="12" x2="9" y2="14"/></svg>`,
    menuValidate: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="8.5"/><polyline points="8.5 12.5 11 15 15.5 9.5"/><line x1="12" y1="2" x2="12" y2="3.5"/><line x1="12" y1="20.5" x2="12" y2="22"/></svg>`,
    menuHelp: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .8c0 1.7-2.5 2.2-2.5 3.7"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    searchCommand: `<svg ${SVG_ATTRS}><circle cx="10" cy="10" r="6.5"/><line x1="19.5" y1="19.5" x2="14.8" y2="14.8"/><polyline points="8 8.5 10 10 8 11.5"/><line x1="10.5" y1="11.5" x2="12.5" y2="11.5"/></svg>`,
    probeChip: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="4"/><path d="M12 2.5v3.5M12 18v3.5M2.5 12H6M18 12h3.5M5.5 5.5l2.5 2.5M16 16l2.5 2.5"/></svg>`,
    labsChip: `<svg ${SVG_ATTRS}><path d="M9 3h6M10 3v5.5L5.2 17a2 2 0 0 0 1.7 3h10.2a2 2 0 0 0 1.7-3L14 8.5V3"/><path d="M7.5 15.5c1.5-1 3 1 4.5 0s3 1 4.5 0"/></svg>`,
    navGizmo: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="8.5"/><path d="M12 12V5M12 12l5.5 3.2M12 12l-5.5 3.2"/><circle cx="12" cy="4.5" r="1.2"/><circle cx="18" cy="15.5" r="1.2"/><circle cx="6" cy="15.5" r="1.2"/></svg>`,
    splitDock: `<svg ${SVG_ATTRS}><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="14" y1="4" x2="14" y2="20"/><line x1="16.5" y1="9" x2="18.5" y2="9"/><line x1="16.5" y1="13" x2="18.5" y2="13"/></svg>`,
    selectCursor: `<svg ${SVG_ATTRS}><path d="M4.5 4l5 13.5 2-5 5-2L4.5 4z"/><path d="M15 19.5h4.5V15"/></svg>`,
    componentAdd: `<svg ${SVG_ATTRS}><path d="M11 3.5l7 4v4.5M11 3.5l-7 4v8l7 4 3-1.7M4 7.5l7 4 7-4M11 11.5v8"/><path d="M18 14v6M15 17h6"/></svg>`,
    fastenerBolt: `<svg ${CAD_ATTRS}><polygon points="8 3 16 3 19 6 16 9 8 9 5 6" fill="currentColor" fill-opacity="0.18" stroke-linejoin="miter"/><path d="M9.5 9v10.5l2.5 2 2.5-2V9M9.5 12.5h5M9.5 16h5" stroke-linejoin="miter"/></svg>`,
    draftingSheet: `<svg ${SVG_ATTRS}><rect x="2.5" y="4" width="19" height="16" rx="1"/><path d="M13 15h8.5v5H13z"/><circle cx="8" cy="11.5" r="3"/><path d="M8 7v9M3.5 11.5h9" stroke-dasharray="2 1.5"/></svg>`,
    sketchPlane: `<svg ${SVG_ATTRS}><polygon points="4 14 10 5 20 8 14 17 4 14"/><line x1="7" y1="9.5" x2="17" y2="12.5"/><line x1="12" y1="6.2" x2="9" y2="15.5"/></svg>`,
    healWrench: `<svg ${SVG_ATTRS}><path d="M15.5 4.5a5 5 0 0 0-6.7 6.7l-5 5a2 2 0 1 0 2.8 2.8l5-5a5 5 0 0 0 6.7-6.7l-2.6 2.6-2.8-2.8 2.6-2.6z"/></svg>`,
    inspectorSliders: `<svg ${SVG_ATTRS}><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="18" r="2"/></svg>`,
    hierarchyTree: `<svg ${SVG_ATTRS}><rect x="3" y="4" width="5" height="4" rx="0.8"/><rect x="14" y="10" width="7" height="4" rx="0.8"/><rect x="14" y="16" width="7" height="4" rx="0.8"/><path d="M5.5 8v10H14M5.5 12H14"/></svg>`,
    terminalCode: `<svg ${SVG_ATTRS}><polyline points="4 16 9.5 11 4 6"/><line x1="11.5" y1="16" x2="20" y2="16"/><line x1="14" y1="6" x2="20" y2="6"/><line x1="16" y1="10" x2="20" y2="10"/></svg>`,
    playTour: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><polygon points="10 8.5 16 12 10 15.5 10 8.5"/></svg>`,
    pauseTour: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><line x1="10" y1="9" x2="10" y2="15"/><line x1="14" y1="9" x2="14" y2="15"/></svg>`,

    // ----------------------------------------------------
    // P&ID Studio (ISA-5.1 / ISO 10628) & Utility Icons
    // ----------------------------------------------------
    pidSelect: `<svg ${SVG_ATTRS}><path d="M4 3.5l6.5 17 2.5-6.5 6.5-2.5L4 3.5z"/><circle cx="18" cy="18" r="2"/></svg>`,
    pidPan: `<svg ${SVG_ATTRS}><path d="M18 11V6.5a1.5 1.5 0 0 0-3 0V11M15 10V4.5a1.5 1.5 0 0 0-3 0V11M12 10.5V6a1.5 1.5 0 0 0-3 0v7M9 12V8.5a1.5 1.5 0 0 0-3 0v6a6.5 6.5 0 0 0 12 3.5v-7"/></svg>`,
    pidPipe: `<svg ${SVG_ATTRS}><path d="M3 7h10a3.5 3.5 0 0 1 3.5 3.5v9.5"/><polyline points="13.5 17 16.5 20 19.5 17"/><circle cx="3" cy="7" r="1"/></svg>`,
    pidEquip: `<svg ${SVG_ATTRS}><rect x="7" y="3" width="10" height="18" rx="4"/><path d="M3 8h4M17 16h4M7 10h10M7 14h10"/></svg>`,
    pidValve: `<svg ${SVG_ATTRS}><polygon points="4 13.5 12 17 4 20.5 4 13.5"/><polygon points="20 13.5 12 17 20 20.5 20 13.5"/><line x1="12" y1="17" x2="12" y2="9"/><path d="M8 9a4 4 0 0 1 8 0H8z"/></svg>`,
    pidInstrument: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="7.5"/><line x1="4.5" y1="12" x2="19.5" y2="12"/><line x1="12" y1="19.5" x2="12" y2="21.5"/></svg>`,
    pidRedline: `<svg ${SVG_ATTRS}><path d="M12 20h8.5"/><path d="M16 4l4 4L9 19l-5 1 1-5L16 4z"/></svg>`,
    pidClear: `<svg ${SVG_ATTRS}><path d="M7 19.5h13M4.5 14.5l7.5-7.5a2 2 0 0 1 2.8 0l4.2 4.2a2 2 0 0 1 0 2.8l-5.5 5.5H8.5l-4-4a1 1 0 0 1 0-1.4z"/><line x1="9" y1="10" x2="14" y2="15"/></svg>`,
    pidMeasure: `<svg ${SVG_ATTRS}><path d="M3 20L20 3M6.5 12.5l2 2M10 9l2 2M13.5 5.5l2 2M12.5 16.5l2 2M16 13l2 2"/></svg>`,
    pidZoomBox: `<svg ${SVG_ATTRS}><path d="M4 8V4h4M16 4h4v4M4 16v4h4"/><circle cx="15" cy="15" r="4"/><line x1="20.5" y1="20.5" x2="17.8" y2="17.8"/></svg>`,
    pidMinimap: `<svg ${SVG_ATTRS}><rect x="3" y="4" width="18" height="16" rx="1.5"/><rect x="13" y="12" width="5.5" height="5" rx="0.5"/><path d="M6 8h7M6 12h4"/></svg>`,
    pidLayers: `<svg ${SVG_ATTRS}><polygon points="12 3 3 7.5 12 12 21 7.5 12 3"/><polyline points="3 12 12 16.5 21 12"/><polyline points="3 16.5 12 21 21 16.5"/></svg>`,
    pidSymbols: `<svg ${SVG_ATTRS}><circle cx="7" cy="7" r="3"/><polygon points="14 4 20 7 14 10 14 4"/><rect x="4" y="14" width="6" height="6" rx="1"/><polygon points="17 14 20 20 14 20 17 14"/></svg>`,
    pidClean: `<svg ${SVG_ATTRS}><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3z"/><polyline points="7 18.5 9.5 21 15 15.5"/></svg>`,
    pidUpgrade: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><polyline points="8.5 13 12 9.5 15.5 13"/><line x1="12" y1="9.5" x2="12" y2="16.5"/></svg>`,
    pidExport: `<svg ${SVG_ATTRS}><path d="M4 14.5v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/><polyline points="8 8.5 12 4.5 16 8.5"/><line x1="12" y1="4.5" x2="12" y2="15.5"/></svg>`,
    pidWarning: `<svg ${SVG_ATTRS}><path d="M10.3 4.2L2.8 17.2a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9.5" x2="12" y2="14"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    pidCheck: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="16" height="16" rx="2"/><polyline points="8.5 12 11 14.5 16 9.5"/></svg>`,
    eye: `<svg ${SVG_ATTRS}><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5-9.5-6.5-9.5-6.5z"/><circle cx="12" cy="12" r="2.8"/></svg>`,
    print: `<svg ${SVG_ATTRS}><path d="M6 8V3h12v5"/><rect x="3" y="8" width="18" height="9" rx="1.5"/><path d="M7 14h10v7H7z"/></svg>`,
    restore: `<svg ${SVG_ATTRS}><rect x="4" y="8" width="11" height="11" rx="1"/><path d="M9 8V5.5A1.5 1.5 0 0 1 10.5 4H19a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 15.5h-4"/></svg>`,
    center: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="7.5"/><line x1="12" y1="2.5" x2="12" y2="6.5"/><line x1="12" y1="17.5" x2="12" y2="21.5"/><line x1="2.5" y1="12" x2="6.5" y2="12"/><line x1="17.5" y1="12" x2="21.5" y2="12"/><circle cx="12" cy="12" r="2"/></svg>`,
    clock: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`,
    book: `<svg ${SVG_ATTRS}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5v-13A2.5 2.5 0 0 1 6.5 3z"/><line x1="9" y1="8" x2="16" y2="8"/><line x1="9" y1="12" x2="14" y2="12"/></svg>`
  });

  function normalizeSize(size) {
    if (size === undefined || size === null || size === '' || typeof size === 'boolean') return null;
    const numeric = typeof size === 'number' ? size : Number(String(size).trim());
    if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 512) return null;
    return Math.round(numeric * 100) / 100;
  }

  function applyAttributes(element, attrSource, skipXmlns) {
    for (const match of attrSource.matchAll(ATTR_RE)) {
      const attrName = match[1];
      if (skipXmlns && attrName === 'xmlns') continue;
      element.setAttribute(attrName, match[2]);
    }
  }

  const api = {
    get: function (name, size) {
      if (typeof name !== 'string' || !Object.hasOwn(ICONS, name)) return '';
      const svg = ICONS[name];
      const px = normalizeSize(size);
      if (px === null) return svg;
      return svg.replace(
        'width="16" height="16"',
        `width="${px}" height="${px}" style="width:${px}px;height:${px}px"`
      );
    },
    has: function (name) {
      return typeof name === 'string' && Object.hasOwn(ICONS, name);
    },
    getAll: function () {
      return ICONS;
    },
    getAllKeys: function () {
      return Object.keys(ICONS);
    },
    createSvgElement: function (name, doc, options) {
      if (typeof name !== 'string' || !Object.hasOwn(ICONS, name)) return null;
      const targetDoc =
        doc === undefined || doc === null ? (typeof document !== 'undefined' ? document : null) : doc;
      if (
        !targetDoc ||
        (typeof targetDoc.createElementNS !== 'function' && typeof targetDoc.createElement !== 'function')
      ) {
        return null;
      }

      const markup = ICONS[name];
      const svgMatch = SVG_TAG_RE.exec(markup);
      if (!svgMatch) return null;

      const usesNamespace = typeof targetDoc.createElementNS === 'function';
      const makeEl = (tag) => (usesNamespace ? targetDoc.createElementNS(SVG_NS, tag) : targetDoc.createElement(tag));

      const svgEl = makeEl('svg');
      if (!svgEl || typeof svgEl.setAttribute !== 'function' || typeof svgEl.appendChild !== 'function') {
        return null;
      }

      applyAttributes(svgEl, svgMatch[1], usesNamespace);

      const opts =
        options && typeof options === 'object'
          ? options
          : typeof options === 'number' || typeof options === 'string'
            ? { size: options }
            : {};

      const px = normalizeSize(opts.size);
      if (px !== null) {
        svgEl.setAttribute('width', String(px));
        svgEl.setAttribute('height', String(px));
        if (svgEl.style && typeof svgEl.style === 'object') {
          svgEl.style.width = `${px}px`;
          svgEl.style.height = `${px}px`;
        }
      }

      const extraClass =
        typeof opts.className === 'string'
          ? opts.className.trim()
          : typeof opts.class === 'string'
            ? opts.class.trim()
            : '';
      if (extraClass) {
        const currentClass = typeof svgEl.getAttribute === 'function' ? svgEl.getAttribute('class') || '' : '';
        const merged =
          currentClass && !extraClass.split(/\s+/).includes(currentClass)
            ? `${currentClass} ${extraClass}`
            : extraClass;
        svgEl.setAttribute('class', merged);
      }

      const sw = normalizeSize(opts.strokeWidth);
      if (sw !== null) {
        svgEl.setAttribute('stroke-width', String(sw));
      }

      if (typeof opts.ariaLabel === 'string' && opts.ariaLabel.trim()) {
        svgEl.setAttribute('aria-label', opts.ariaLabel.trim());
        svgEl.setAttribute('role', 'img');
        if (typeof svgEl.removeAttribute === 'function') {
          svgEl.removeAttribute('aria-hidden');
        }
      }

      for (const childMatch of svgMatch[2].matchAll(CHILD_TAG_RE)) {
        const child = makeEl(childMatch[1]);
        if (!child || typeof child.setAttribute !== 'function') continue;
        applyAttributes(child, childMatch[2], false);
        svgEl.appendChild(child);
      }

      return svgEl;
    },
    hydrateAll: function (container) {
      const root = container || (typeof document !== 'undefined' ? document : null);
      if (!root || typeof root.querySelectorAll !== 'function') return;
      const slots = root.querySelectorAll('[data-omni-icon]');
      if (!slots) return;
      const hydrateSlot = (slot) => {
        if (!slot || typeof slot.getAttribute !== 'function') return;
        const iconKey = slot.getAttribute('data-omni-icon');
        if (typeof iconKey === 'string' && Object.hasOwn(ICONS, iconKey)) {
          const rawSize = slot.getAttribute('data-icon-size');
          const px = normalizeSize(rawSize);
          const svg = px !== null ? api.get(iconKey, px) : api.get(iconKey);
          slot.innerHTML = svg;
        }
      };
      if (typeof slots.forEach === 'function') {
        slots.forEach(hydrateSlot);
      } else if (typeof slots.length === 'number') {
        for (let i = 0; i < slots.length; i += 1) {
          hydrateSlot(slots[i]);
        }
      }
    },
    hydrateIcons: function (container) {
      return api.hydrateAll(container);
    }
  };
  return Object.freeze(api);
});
