/**
 * OmniEng experimental node-and-wire visual canvas helper
 *
 * Supports block and port descriptors, midpoint-based orthogonal wire paths,
 * and SVG rendering. It does not simulate signals, detect algebraic loops,
 * route around obstacles, or calculate cycle-safe paths.
 *
 * Experimental implementation; release maturity and provenance are not established.
 */

'use strict';

class CanvasBlockNode {
  constructor(id, type, x, y, width = 120, height = 70) {
    this.id = id;
    this.type = type; // 'Gain', 'Integrator', 'Sum', 'TransferFcn', 'Scope', 'Source'
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.inputs = []; // Array of port IDs
    this.outputs = []; // Array of port IDs
    this.parameters = {};
    this.probedSignalValue = null;
    this.onPortsChanged = null;
  }

  addInputPort(name) {
    const port = { id: `${this.id}_in_${this.inputs.length}`, name, type: 'input' };
    this.inputs.push(port);
    if (typeof this.onPortsChanged === 'function') this.onPortsChanged();
    return port;
  }

  addOutputPort(name) {
    const port = { id: `${this.id}_out_${this.outputs.length}`, name, type: 'output' };
    this.outputs.push(port);
    if (typeof this.onPortsChanged === 'function') this.onPortsChanged();
    return port;
  }

  getPortPosition(portId) {
    const inIdx = this.inputs.findIndex((p) => p.id === portId);
    if (inIdx >= 0) {
      return {
        x: this.x,
        y: this.y + (inIdx + 1) * (this.height / (this.inputs.length + 1))
      };
    }
    const outIdx = this.outputs.findIndex((p) => p.id === portId);
    if (outIdx >= 0) {
      return {
        x: this.x + this.width,
        y: this.y + (outIdx + 1) * (this.height / (this.outputs.length + 1))
      };
    }
    return { x: this.x, y: this.y };
  }
}

class CanvasWireRoute {
  constructor(fromPort, toPort) {
    this.fromPort = fromPort;
    this.toPort = toPort;
    this.points = []; // Array of { x, y } waypoints for orthogonal routing
    this.signalValue = null;
  }
}

class InteractiveBlockCanvasEngine {
  constructor() {
    this.blocks = new Map();
    this.wires = [];
    this.selectedBlock = null;
    this.activeProbe = null;
  }

  createBlock(id, type, x, y, width = 120, height = 70) {
    if (this.blocks.has(id)) return null;
    const safeW = Number.isFinite(width) && width >= 40 ? width : 120;
    const safeH = Number.isFinite(height) && height >= 30 ? height : 70;
    const block = new CanvasBlockNode(id, type, x, y, safeW, safeH);
    block.onPortsChanged = () => this.updateAllWires();
    this.blocks.set(id, block);
    return block;
  }

  _findPortBlock(portId, direction) {
    const portList = direction === 'input' ? 'inputs' : 'outputs';
    for (const block of this.blocks.values()) {
      if (block[portList].some((port) => port.id === portId)) return block;
    }
    return null;
  }

  connectPorts(fromPortId, toPortId) {
    if (!fromPortId || !toPortId || fromPortId === toPortId) return null;
    const fromBlock = this._findPortBlock(fromPortId, 'output');
    const toBlock = this._findPortBlock(toPortId, 'input');
    if (!fromBlock || !toBlock || fromBlock === toBlock) return null;
    const existing = this.wires.find((w) => w.fromPort === fromPortId && w.toPort === toPortId);
    if (existing) {
      this.computeOrthogonalRouting(existing);
      return existing;
    }
    const wire = new CanvasWireRoute(fromPortId, toPortId);
    this.wires.push(wire);
    this.computeOrthogonalRouting(wire);
    return wire;
  }

  moveBlock(blockId, x, y) {
    const block = this.blocks.get(blockId);
    if (!block || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    block.x = x;
    block.y = y;
    this.updateAllWires();
    return true;
  }

  resizeBlock(blockId, width, height) {
    const block = this.blocks.get(blockId);
    if (!block || !Number.isFinite(width) || !Number.isFinite(height)) return false;
    block.width = Math.max(40, width);
    block.height = Math.max(30, height);
    this.updateAllWires();
    return true;
  }

  removeBlock(blockId) {
    const block = this.blocks.get(blockId);
    if (!block) return false;
    const ownedPorts = new Set([...block.inputs.map((p) => p.id), ...block.outputs.map((p) => p.id)]);
    this.wires = this.wires.filter((w) => !ownedPorts.has(w.fromPort) && !ownedPorts.has(w.toPort));
    this.blocks.delete(blockId);
    if (this.selectedBlock === block || this.selectedBlock?.id === blockId) {
      this.selectedBlock = null;
    }
    return true;
  }

  disconnectPorts(fromPortId, toPortId) {
    const before = this.wires.length;
    this.wires = this.wires.filter((w) => !(w.fromPort === fromPortId && w.toPort === toPortId));
    return this.wires.length !== before;
  }

  updateAllWires() {
    for (const wire of this.wires) {
      this.computeOrthogonalRouting(wire);
    }
  }

  /**
   * Computes clean Manhattan orthogonal path [p0, p1, p2, p3] between ports
   * @param {CanvasWireRoute} wire
   */
  computeOrthogonalRouting(wire) {
    const fromBlock = this._findPortBlock(wire.fromPort, 'output');
    const toBlock = this._findPortBlock(wire.toPort, 'input');
    if (!fromBlock || !toBlock) {
      // Never render a ghost route through arbitrary canvas coordinates when a
      // port was removed or a wire came from an invalid imported model.
      wire.points = [];
      return;
    }
    const pStart = fromBlock.getPortPosition(wire.fromPort);
    const pEnd = toBlock.getPortPosition(wire.toPort);

    const midX = (pStart.x + pEnd.x) / 2.0;
    wire.points = [
      { x: pStart.x, y: pStart.y },
      { x: midX, y: pStart.y },
      { x: midX, y: pEnd.y },
      { x: pEnd.x, y: pEnd.y }
    ];
  }

  _isLight() {
    return typeof document !== 'undefined' ? Boolean(document.body?.classList?.contains?.('theme-light')) : true;
  }

  _isHighContrast() {
    return typeof document !== 'undefined'
      ? Boolean(document.body?.classList?.contains?.('theme-high-contrast'))
      : false;
  }

  _escapeXml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Generates clean SVG markup representation of the current block diagram
   * @returns {string} SVG xml
   */
  renderToSVG(width = 800, height = 600) {
    const safeWidth = Number.isFinite(width) && width > 0 ? width : 800;
    const safeHeight = Number.isFinite(height) && height > 0 ? height : 600;
    const light = this._isLight();
    const highContrast = !light && this._isHighContrast();
    const bgFallback = light ? '#f1f5f9' : highContrast ? '#000000' : '#222731';
    const gridFallback = light ? '#cbd5e1' : '#475569';
    const wireFallback = light ? '#0284c7' : highContrast ? '#6aa8ff' : '#38bdf8';
    const blockFillFallback = light ? '#ffffff' : highContrast ? '#12161f' : '#3b4252';
    const blockStrokeFallback = wireFallback;
    const titleFallback = light ? '#0f172a' : highContrast ? '#ffffff' : '#f8fafc';
    const subFallback = light ? '#475569' : highContrast ? '#cbd5e1' : '#94a3b8';

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}" viewBox="0 0 ${safeWidth} ${safeHeight}" style="background:var(--surface-0, ${bgFallback}); font-family:var(--font-ui, sans-serif);">\n`;

    // 1. Grid lines
    svg += `  <defs>
    <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <path d="M 20 0 L 0 0 0 20" fill="none" stroke="var(--line-soft, ${gridFallback})" stroke-width="0.8"/>
    </pattern>
  </defs>
  <rect width="100%" height="100%" fill="url(#grid)" />\n`;

    // 2. Draw wires
    for (const wire of this.wires) {
      if (wire.points.length >= 2) {
        let pathD = `M ${wire.points[0].x} ${wire.points[0].y}`;
        for (let i = 1; i < wire.points.length; i++) {
          pathD += ` L ${wire.points[i].x} ${wire.points[i].y}`;
        }
        svg += `  <path d="${pathD}" fill="none" stroke="var(--accent-text, var(--accent, ${wireFallback}))" stroke-width="2.5" stroke-linecap="round"/>\n`;
      }
    }

    // 3. Draw blocks
    for (const b of this.blocks.values()) {
      svg += `  <g transform="translate(${b.x}, ${b.y})">
    <rect width="${b.width}" height="${b.height}" rx="6" fill="var(--surface-2, ${blockFillFallback})" stroke="var(--accent-text, var(--accent, ${blockStrokeFallback}))" stroke-width="1.8"/>
    <text x="${b.width / 2}" y="${b.height / 2 - 2}" fill="var(--fg-1, ${titleFallback})" font-size="12" font-weight="bold" text-anchor="middle" dominant-baseline="middle">${this._escapeXml(b.id)}</text>
    <text x="${b.width / 2}" y="${b.height / 2 + 14}" fill="var(--fg-3, ${subFallback})" font-size="10" text-anchor="middle" dominant-baseline="middle">${this._escapeXml(b.type)}</text>
  </g>\n`;
    }

    svg += `</svg>`;
    return svg;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CanvasBlockNode,
    CanvasWireRoute,
    InteractiveBlockCanvasEngine
  };
}
if (typeof window !== 'undefined') {
  window.CanvasBlockNode = CanvasBlockNode;
  window.CanvasWireRoute = CanvasWireRoute;
  window.InteractiveBlockCanvasEngine = InteractiveBlockCanvasEngine;
}
