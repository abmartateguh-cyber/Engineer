'use strict';

/**
 * ISA-5.1 / ISO 14617 symbol library — Tier-1 P&ID drawing primitives.
 *
 * Rules obeyed by every symbol renderer in this file:
 *  1. svgArgs + geometry: each symbol is a function returning [width, height, parts[]]
 *  2. Monochrome only — every element uses stroke="#1a1a1a" (or fill with the same)
 *  3. All coordinate values are user units in mm, origin at the symbol center
 *  4. Deterministic — no color, no randomness, no per-render variation
 *  5. Every symbol displays exactly one ISA-5.1/ISO 14617 glyph
 */

/* ------------------------------ Valve bodies ------------------------------ */

const gateValve = () => {
  const parts = [];
  parts.push('<path d="M-8 0 L-3 -5 L3 -5 L8 0 L3 5 L-3 5 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="1.1"/>');
  parts.push('<line x1="0" y1="0" x2="0" y2="-7" stroke="#1a1a1a" stroke-width="1.0"/>');
  parts.push('<line x1="-5" y1="-7" x2="5" y2="-7" stroke="#1a1a1a" stroke-width="1.8"/>');
  return parts;
};

const globeValve = () => {
  const parts = [];
  parts.push('<path d="M-8 0 L-3 -5 L3 -5 L8 0 L3 5 L-3 5 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="1.1"/>');
  parts.push('<circle cx="0" cy="0" r="2.2" fill="#1a1a1a" stroke="#1a1a1a" stroke-width="1.0"/>');
  parts.push('<line x1="0" y1="0" x2="0" y2="-7" stroke="#1a1a1a" stroke-width="1.0"/>');
  parts.push('<line x1="-5" y1="-7" x2="5" y2="-7" stroke="#1a1a1a" stroke-width="1.8"/>');
  return parts;
};

const ballValve = () => {
  const parts = [];
  parts.push('<path d="M-8 0 L-3 -5 L3 -5 L8 0 L3 5 L-3 5 Z" fill="#ffffff" stroke="#1a1a1a" stroke-width="1.1"/>');
  parts.push('<circle cx="0" cy="0" r="2.6" fill="none" stroke="#1a1a1a" stroke-width="1.1"/>');
  parts.push('<line x1="0" y1="0" x2="0" y2="-7" stroke="#1a1a1a" stroke-width="1.0"/>');
  parts.push('<line x1="-5" y1="-7" x2="5" y2="-7" stroke="#1a1a1a" stroke-width="1.8"/>');
  return parts;
};

const checkValve = () => {
  const parts = [];
  parts.push('<path d="M-8 -5 L-3 0 L-8 5" fill="none" stroke="#1a1a1a" stroke-width="1.1"/>');
  parts.push('<line x1="0" y1="-5.5" x2="0" y2="5.5" stroke="#1a1a1a" stroke-width="1.6"/>');
  return parts;
};

const butterflyValve = () => {
  const parts = [];
  parts.push('<line x1="-8" y1="0" x2="8" y2="0" stroke="#1a1a1a" stroke-width="1.1"/>');
  parts.push('<line x1="0" y1="-5.5" x2="0" y2="5.5" stroke="#1a1a1a" stroke-width="1.6"/>');
  return parts;
};

const Actuators = {
  diaphragmSpring: () => ['<path d="M-5 0 A5 5 0 0 1 5 0" fill="#ffffff" stroke="#1a1a1a" stroke-width="1.1"/>'],
  piston: () => ['<line x1="-4" y1="-14" x2="4" y2="-14" stroke="#1a1a1a" stroke-width="1.1"/>'],
  motor: (x, y) => [
    `<circle cx="${x || 0}" cy="${(y || 0) - 12}" r="4" fill="none" stroke="#1a1a1a" stroke-width="1.1"/>`,
    `<text x="${x || 0}" y="${(y || 0) - 10.2}" font-size="5" font-weight="bold" text-anchor="middle" fill="#1a1a1a">M</text>`
  ]
};

/* ---------------------- Equipment per ISO 14617 ---------------------------- */

const Equipment = {
  wellhead: () => [
    '<circle cx="0" cy="0" r="10"/>',
    '<circle cx="0" cy="0" r="2.6" fill="#1a1a1a"/>',
    '<line x1="0" y1="-10" x2="0" y2="-16"/>',
    '<line x1="-4.5" y1="-13" x2="4.5" y2="-13"/>'
  ],
  slugCatcher: () => [
    '<ellipse cx="-42" cy="0" rx="9" ry="12"/>',
    '<ellipse cx="42" cy="0" rx="9" ry="12"/>',
    '<line x1="-42" y1="-12" x2="42" y2="-12"/>',
    '<line x1="-42" y1="12" x2="42" y2="12"/>'
  ],
  knockoutDrum: () => [
    '<rect x="-24" y="-12" width="48" height="24" rx="3"/>',
    '<line x1="-24" y1="0" x2="24" y2="0" stroke-dasharray="2 1.5"/>'
  ],
  horizontalVessel: () => [
    '<rect x="-40" y="-14" width="80" height="28" rx="2"/>',
    '<line x1="-40" y1="0" x2="40" y2="0" stroke-dasharray="2 1.5"/>'
  ],
  verticalSeparator: () => [
    '<rect x="-16" y="-24" width="32" height="48" rx="2"/>',
    '<line x1="0" y1="-24" x2="0" y2="24" stroke-dasharray="2 1.5"/>',
    '<line x1="-16" y1="24" x2="16" y2="24"/>',
    '<line x1="-16" y1="-24" x2="16" y2="-24"/>'
  ],
  centrifugalCompressor: () => [
    '<path d="M-12 -9 L6 -9 L14 0 L6 9 L-12 9 Z" fill="none"/>',
    '<path d="M-12 0 L12 0" stroke-width="1.2"/>'
  ],
  reciprocatingCompressor: () => [
    '<path d="M-12 -9 L-4 -9 L-4 9 L-12 9 Z" fill="none"/>',
    '<path d="M-4 0 L12 0" stroke-width="1.2"/>'
  ],
  storageConeRoofTank: () => [
    '<path d="M-24 -6 L-24 18 L24 18 L24 -6 L0 -12 Z" fill="none"/>'
  ],
  flareStack: () => [
    '<line x1="0" y1="-36" x2="0" y2="26"/>',
    '<line x1="-12" y1="26" x2="12" y2="26"/>',
    '<path d="M0 -36 L6 -28 L0 -18 L-6 -28 Z" fill="none"/>',
    '<path d="M0 -32 L3 -27 Z" fill="none"/>'
  ],
  pigLauncher: () => [
    '<path d="M-30 -10 L-42 0 L-30 10 Z" fill="none"/>',
    '<rect x="-30" y="-10" width="60" height="20" rx="6" fill="none"/>',
    '<line x1="24" y1="-10" x2="24" y2="10"/>'
  ],
  pigReceiver: () => [
    '<rect x="-30" y="-10" width="60" height="20" rx="6" fill="none"/>',
    '<path d="M-30 -10 L-42 0 L-30 10 Z" fill="none"/>',
    '<path d="M-42 0 L-30 0"/>'
  ]
};

const ActuatorGlyphs = {
  diaphragmSpring: Actuators.diaphragmSpring,
  piston: Actuators.piston,
  motor: Actuators.motor,
  solenoid: () => ['<text x="0" y="-9.8" font-size="5" font-weight="bold" text-anchor="middle" fill="#1a1a1a">S</text>']
};

module.exports = {
  gateValve,
  globeValve,
  ballValve,
  checkValve,
  butterflyValve,
  Actuators,
  ActuatorGlyphs,
  Equipment
};
