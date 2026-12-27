/**
 * Experimental 2D block-diagram view for caller-supplied dimensionless signal graphs.
 * The canvas only displays a model and time-series samples returned by the controls engine.
 */

class BlockDiagramUI {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext('2d');

    // Pan & Zoom Camera
    this.zoom = 1.0;
    this.pan = { x: 0, y: 0 };
    this.isPanning = false;
    this.draggedBlock = null;
    this.dragOffset = { x: 0, y: 0 };
    this.selectedBlock = null;
    this.wiringFrom = null;
    this.wiringCursor = null;
    this.lastMouse = { x: 0, y: 0 };

    this.blocks = [];
    this.wires = [];
    this.simulationResult = null;

    this.init();
  }

  init() {
    this.onResize();
    this._onResize = () => this.onResize();
    window.addEventListener('resize', this._onResize);
    if (typeof ResizeObserver !== 'undefined') {
      const host = this.canvas.closest('.canvas-host') || this.canvas.parentElement;
      if (host) {
        this._resizeObs = new ResizeObserver(() => this.onResize());
        this._resizeObs.observe(host);
      }
    }
    this.setupInteractions();
    this.render();
  }

  _resetTransientInteractions() {
    this.draggedBlock = null;
    this._dragStartPos = null;
    this.resizingBlock = null;
    this._resizeStartSize = null;
    this.draggingWire = null;
    this._wireDragChanged = false;
    this.wiringFrom = null;
    this.wiringCursor = null;
    this.isPanning = false;
  }

  destroy() {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this._onMouseMove) window.removeEventListener('mousemove', this._onMouseMove);
      if (this._onMouseUp) window.removeEventListener('mouseup', this._onMouseUp);
      if (this._onBlur) window.removeEventListener('blur', this._onBlur);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function' && this._onThemeChange) {
      document.removeEventListener('omni:theme-change', this._onThemeChange);
    }
    if (this.canvas && typeof this.canvas.removeEventListener === 'function') {
      if (this._onCanvasMouseDown) this.canvas.removeEventListener('mousedown', this._onCanvasMouseDown);
      if (this._onCanvasWheel) this.canvas.removeEventListener('wheel', this._onCanvasWheel);
      if (this._onCanvasDblClick) this.canvas.removeEventListener('dblclick', this._onCanvasDblClick);
    }
    this._resizeObs?.disconnect?.();
    this._resizeObs = null;
    this._resetTransientInteractions();
  }

  _logicalSize() {
    const dpr = Number.isFinite(this.dpr) && this.dpr > 0 ? this.dpr : 1;
    const width =
      Number.isFinite(this.logicalWidth) && this.logicalWidth > 0 && dpr > 1
        ? this.logicalWidth
        : (this.canvas?.width || 800) / dpr;
    const height =
      Number.isFinite(this.logicalHeight) && this.logicalHeight > 0 && dpr > 1
        ? this.logicalHeight
        : (this.canvas?.height || 500) / dpr;
    return { width, height, dpr };
  }

  onResize() {
    if (!this.canvas) return;
    const cssW = this.canvas.clientWidth || 800;
    const cssH = this.canvas.clientHeight || 500;
    const hasSetTransform = typeof this.ctx?.setTransform === 'function';
    const rawDpr =
      typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    const dpr = hasSetTransform ? Math.min(3, Math.max(1, rawDpr)) : 1;
    this.dpr = dpr;
    this.logicalWidth = cssW;
    this.logicalHeight = cssH;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    if (hasSetTransform) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.render();
  }

  _getPointerMetrics(e) {
    const { width: logicalW, height: logicalH } = this._logicalSize();
    const rect =
      this.canvas && typeof this.canvas.getBoundingClientRect === 'function'
        ? this.canvas.getBoundingClientRect()
        : { left: 0, top: 0, width: logicalW, height: logicalH };
    const scaleX = rect && Number.isFinite(rect.width) && rect.width > 0 ? logicalW / rect.width : 1;
    const scaleY = rect && Number.isFinite(rect.height) && rect.height > 0 ? logicalH / rect.height : 1;
    const clientX = Number.isFinite(e?.clientX) ? e.clientX : 0;
    const clientY = Number.isFinite(e?.clientY) ? e.clientY : 0;
    const mouseX = (clientX - (rect?.left || 0)) * scaleX;
    const mouseY = (clientY - (rect?.top || 0)) * scaleY;
    const zoom = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 1;
    return {
      rect,
      scaleX,
      scaleY,
      clientX,
      clientY,
      mouseX,
      mouseY,
      worldX: (mouseX - this.pan.x) / zoom,
      worldY: (mouseY - this.pan.y) / zoom
    };
  }

  _findOutputPortBlock(worldX, worldY) {
    const zoom = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 1;
    const threshold = 9 / Math.max(0.5, zoom);
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const b = this.blocks[i];
      const portX = b.x + b.w;
      const portY = b.y + b.h / 2;
      if (Math.hypot(worldX - portX, worldY - portY) <= threshold) {
        return b;
      }
    }
    return null;
  }

  _findWireTargetBlock(worldX, worldY, sourceBlock) {
    const zoom = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 1;
    const threshold = 12 / Math.max(0.5, zoom);
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const b = this.blocks[i];
      if (!b || b === sourceBlock) continue;
      const inX = b.x;
      const inY = b.y + b.h / 2;
      if (Math.hypot(worldX - inX, worldY - inY) <= threshold) {
        return b;
      }
      if (worldX >= b.x && worldX <= b.x + b.w && worldY >= b.y && worldY <= b.y + b.h) {
        return b;
      }
    }
    return null;
  }

  connectBlocks(fromBlockId, toBlockId) {
    if (!fromBlockId || !toBlockId || fromBlockId === toBlockId) return false;
    const hasSrc = this.blocks.some((b) => b.id === fromBlockId);
    const hasDst = this.blocks.some((b) => b.id === toBlockId);
    if (!hasSrc || !hasDst) return false;
    const exists = this.wires.some((w) => w.from === fromBlockId && w.to === toBlockId);
    if (exists) return false;
    this.wires.push({ from: fromBlockId, to: toBlockId });
    this.simulationResult = null;
    this.render();
    if (typeof this.onModelChange === 'function') {
      this.onModelChange(this.blocks, this.wires);
    }
    return true;
  }

  disconnectBlocks(fromBlockId, toBlockId) {
    const before = this.wires.length;
    this.wires = this.wires.filter((w) => !(w.from === fromBlockId && w.to === toBlockId));
    if (this.wires.length === before) return false;
    this.simulationResult = null;
    this.render();
    if (typeof this.onModelChange === 'function') {
      this.onModelChange(this.blocks, this.wires);
    }
    return true;
  }

  _findResizeHandleBlock(worldX, worldY) {
    const zoom = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 1;
    const hitPad = 10 / Math.max(0.5, zoom);
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const b = this.blocks[i];
      if (!b) continue;
      if (!this.selectedBlock || this.selectedBlock.id !== b.id) continue;
      const hx = b.x + b.w;
      const hy = b.y + b.h;
      if (Math.abs(worldX - hx) <= hitPad && Math.abs(worldY - hy) <= hitPad) {
        return b;
      }
    }
    return null;
  }

  _wireGeometry(wire) {
    const src = this.blocks.find((b) => b.id === wire.from);
    const dst = this.blocks.find((b) => b.id === wire.to);
    if (!src || !dst) return null;
    const x1 = src.x + src.w;
    const y1 = src.y + src.h / 2;
    const x2 = dst.x;
    const y2 = dst.y + dst.h / 2;
    const baseMidX = (x1 + x2) / 2;
    const baseMidY = (y1 + y2) / 2;
    const offsetX = Number.isFinite(wire.midOffsetX) ? wire.midOffsetX : 0;
    const offsetY = Number.isFinite(wire.midOffsetY) ? wire.midOffsetY : 0;
    const midX = baseMidX + offsetX;
    const midY = baseMidY + offsetY;
    const dx = Math.abs(x2 - x1) * 0.5;
    // A cubic Bezier reaches its midpoint at 1/2, so use 4/3 of the
    // requested offset on the control points to make the visible midpoint
    // exactly match the draggable handle position.
    const controlOffsetX = offsetX * (4 / 3);
    const controlOffsetY = offsetY * (4 / 3);
    return {
      x1,
      y1,
      x2,
      y2,
      baseMidX,
      baseMidY,
      midX,
      midY,
      control1X: x1 + dx + controlOffsetX,
      control1Y: y1 + controlOffsetY,
      control2X: x2 - dx + controlOffsetX,
      control2Y: y2 + controlOffsetY
    };
  }

  _findWireHandle(worldX, worldY) {
    const zoom = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 1;
    const threshold = 10 / Math.max(0.5, zoom);
    for (let i = this.wires.length - 1; i >= 0; i--) {
      const w = this.wires[i];
      const geometry = this._wireGeometry(w);
      if (!geometry) continue;
      // Do not steal a block-body drag when a wire crosses a block.
      const overBlock = this.blocks.some(
        (b) => worldX >= b.x && worldX <= b.x + b.w && worldY >= b.y && worldY <= b.y + b.h
      );
      if (overBlock) continue;
      if (Math.hypot(worldX - geometry.midX, worldY - geometry.midY) <= threshold) {
        return { wire: w, baseMidX: geometry.baseMidX, baseMidY: geometry.baseMidY };
      }
    }
    return null;
  }

  _minBlockSize(block) {
    return { width: 80, height: block && block.type === 'scope' ? 70 : 50 };
  }

  resizeBlock(blockId, w, h, snap = true) {
    const block = this.blocks.find((b) => b.id === blockId);
    if (!block || !Number.isFinite(w) || !Number.isFinite(h)) return false;
    const minSize = this._minBlockSize(block);
    const nextW = Math.max(minSize.width, snap ? Math.round(w / 5) * 5 : Math.round(w));
    const nextH = Math.max(minSize.height, snap ? Math.round(h / 5) * 5 : Math.round(h));
    block.w = nextW;
    block.h = nextH;
    this.render();
    if (typeof this.onModelChange === 'function') {
      this.onModelChange(this.blocks, this.wires);
    }
    return true;
  }

  moveBlock(blockId, x, y, snap = true) {
    const block = this.blocks.find((b) => b.id === blockId);
    if (!block || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    block.x = snap ? Math.round(x / 5) * 5 : x;
    block.y = snap ? Math.round(y / 5) * 5 : y;
    this.render();
    if (typeof this.onModelChange === 'function') {
      this.onModelChange(this.blocks, this.wires);
    }
    return true;
  }

  setupInteractions() {
    this._onCanvasMouseDown = (e) => {
      const button = e && e.button !== undefined ? e.button : 0;
      if (button !== 0 && button !== 1) return;
      const { clientX, clientY, worldX, worldY } = this._getPointerMetrics(e);

      // Left-clicking the bottom-right resize handle resizes the block
      if (button === 0) {
        const resizeOwner = this._findResizeHandleBlock(worldX, worldY);
        if (resizeOwner) {
          this.resizingBlock = resizeOwner;
          this.selectedBlock = resizeOwner;
          this._resizeStartSize = { w: resizeOwner.w, h: resizeOwner.h };
          if (typeof this.onSelect === 'function') this.onSelect(this.selectedBlock);
          this.render();
          return;
        }
      }

      // Left-clicking directly on an output port starts a visual wire connection drag
      if (button === 0) {
        const portOwner = this._findOutputPortBlock(worldX, worldY);
        if (portOwner) {
          this.wiringFrom = portOwner;
          this.wiringCursor = { x: worldX, y: worldY };
          this.selectedBlock = portOwner;
          if (typeof this.onSelect === 'function') this.onSelect(this.selectedBlock);
          this.render();
          return;
        }
      }

      // Left-clicking a wire midpoint handle adjusts the wire curve offset
      if (button === 0) {
        const wireHit = this._findWireHandle(worldX, worldY);
        if (wireHit) {
          this.draggingWire = wireHit;
          this._wireDragChanged = false;
          this.render();
          return;
        }
      }

      // Check if clicking inside a block for dragging (left click)
      let hit = null;
      if (button === 0) {
        for (let i = this.blocks.length - 1; i >= 0; i--) {
          const b = this.blocks[i];
          if (worldX >= b.x && worldX <= b.x + b.w && worldY >= b.y && worldY <= b.y + b.h) {
            hit = b;
            break;
          }
        }
      }

      if (hit) {
        this.draggedBlock = hit;
        this.selectedBlock = hit;
        this.dragOffset = { x: worldX - hit.x, y: worldY - hit.y };
        this._dragStartPos = { x: hit.x, y: hit.y };
        if (typeof this.onSelect === 'function') this.onSelect(this.selectedBlock);
      } else {
        this.isPanning = true;
        if (button === 0) {
          this.selectedBlock = null;
          if (typeof this.onSelect === 'function') this.onSelect(null);
        }
        this.lastMouse = { x: clientX, y: clientY };
      }
      this.render();
    };
    this.canvas.addEventListener('mousedown', this._onCanvasMouseDown);

    this._onMouseMove = (e) => {
      if (!this.draggedBlock && !this.resizingBlock && !this.draggingWire && !this.isPanning && !this.wiringFrom) {
        if (this.canvas && this.canvas.style) {
          const { worldX, worldY } = this._getPointerMetrics(e);
          this.canvas.style.cursor = this._findResizeHandleBlock(worldX, worldY)
            ? 'nwse-resize'
            : this._findWireHandle(worldX, worldY)
              ? 'grab'
              : '';
        }
        return;
      }
      const freeSnap = Boolean(e && e.altKey);
      if (this.resizingBlock) {
        const { worldX, worldY } = this._getPointerMetrics(e);
        const rawW = worldX - this.resizingBlock.x;
        const rawH = worldY - this.resizingBlock.y;
        const minSize = this._minBlockSize(this.resizingBlock);
        this.resizingBlock.w = Math.max(minSize.width, freeSnap ? Math.round(rawW) : Math.round(rawW / 5) * 5);
        this.resizingBlock.h = Math.max(minSize.height, freeSnap ? Math.round(rawH) : Math.round(rawH / 5) * 5);
        this.render();
      } else if (this.draggingWire) {
        const { worldX, worldY } = this._getPointerMetrics(e);
        const nextOffsetX = worldX - this.draggingWire.baseMidX;
        const nextOffsetY = worldY - this.draggingWire.baseMidY;
        if (
          nextOffsetX !== (this.draggingWire.wire.midOffsetX || 0) ||
          nextOffsetY !== (this.draggingWire.wire.midOffsetY || 0)
        ) {
          this._wireDragChanged = true;
        }
        this.draggingWire.wire.midOffsetX = nextOffsetX;
        this.draggingWire.wire.midOffsetY = nextOffsetY;
        this.render();
      } else if (this.wiringFrom) {
        const { worldX, worldY } = this._getPointerMetrics(e);
        this.wiringCursor = { x: worldX, y: worldY };
        this.render();
      } else if (this.draggedBlock) {
        const { worldX, worldY } = this._getPointerMetrics(e);
        const rawX = worldX - this.dragOffset.x;
        const rawY = worldY - this.dragOffset.y;
        // Snap to 5px grid unless Alt is held for free positioning
        this.draggedBlock.x = freeSnap ? Math.round(rawX) : Math.round(rawX / 5) * 5;
        this.draggedBlock.y = freeSnap ? Math.round(rawY) : Math.round(rawY / 5) * 5;
        this.render();
      } else if (this.isPanning) {
        const { scaleX, scaleY, clientX, clientY } = this._getPointerMetrics(e);
        const dx = (clientX - this.lastMouse.x) * scaleX;
        const dy = (clientY - this.lastMouse.y) * scaleY;
        this.pan.x += dx;
        this.pan.y += dy;
        this.lastMouse = { x: clientX, y: clientY };
        this.render();
      }
    };
    window.addEventListener('mousemove', this._onMouseMove);

    this._onMouseUp = (e) => {
      if (this.resizingBlock) {
        const resized =
          !this._resizeStartSize ||
          this.resizingBlock.w !== this._resizeStartSize.w ||
          this.resizingBlock.h !== this._resizeStartSize.h;
        this.resizingBlock = null;
        this._resizeStartSize = null;
        if (resized) {
          this.render();
          if (typeof this.onModelChange === 'function') {
            this.onModelChange(this.blocks, this.wires);
          }
        }
        return;
      }
      if (this.draggingWire) {
        const changed = this._wireDragChanged;
        this.draggingWire = null;
        this._wireDragChanged = false;
        this.render();
        if (changed && typeof this.onModelChange === 'function') {
          this.onModelChange(this.blocks, this.wires);
        }
        return;
      }
      if (this.wiringFrom) {
        const source = this.wiringFrom;
        const dropCoords =
          e && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
            ? this._getPointerMetrics(e)
            : this.wiringCursor
              ? { worldX: this.wiringCursor.x, worldY: this.wiringCursor.y }
              : null;
        this.wiringFrom = null;
        this.wiringCursor = null;
        const target = dropCoords ? this._findWireTargetBlock(dropCoords.worldX, dropCoords.worldY, source) : null;
        if (target) {
          this.connectBlocks(source.id, target.id);
        } else {
          this.render();
        }
        return;
      }
      const movedBlock =
        this.draggedBlock &&
        (!this._dragStartPos ||
          this.draggedBlock.x !== this._dragStartPos.x ||
          this.draggedBlock.y !== this._dragStartPos.y);
      this.draggedBlock = null;
      this._dragStartPos = null;
      this.isPanning = false;
      if (movedBlock) {
        this.render();
        if (typeof this.onModelChange === 'function') {
          this.onModelChange(this.blocks, this.wires);
        }
      }
    };
    window.addEventListener('mouseup', this._onMouseUp);

    this._onBlur = () => {
      const movedBlock =
        this.draggedBlock &&
        (!this._dragStartPos ||
          this.draggedBlock.x !== this._dragStartPos.x ||
          this.draggedBlock.y !== this._dragStartPos.y);
      const resizedBlock =
        this.resizingBlock &&
        (!this._resizeStartSize ||
          this.resizingBlock.w !== this._resizeStartSize.w ||
          this.resizingBlock.h !== this._resizeStartSize.h);
      const changedWire = Boolean(this.draggingWire && this._wireDragChanged);
      const hadTransient = Boolean(
        this.wiringFrom || this.draggedBlock || this.resizingBlock || this.draggingWire || this.isPanning
      );
      this._resetTransientInteractions();
      if (hadTransient) this.render();
      if ((movedBlock || resizedBlock || changedWire) && typeof this.onModelChange === 'function') {
        this.onModelChange(this.blocks, this.wires);
      }
    };
    window.addEventListener('blur', this._onBlur);

    this._onCanvasWheel = (e) => {
      if (typeof e?.preventDefault === 'function') e.preventDefault();
      const { scaleX, scaleY, mouseX, mouseY } = this._getPointerMetrics(e);
      const isPinch = Boolean(e?.ctrlKey || e?.metaKey);
      const hasDeltaX = typeof e?.deltaX === 'number' && Number.isFinite(e.deltaX);
      const isMouseWheel =
        !hasDeltaX ||
        e.deltaMode === 1 ||
        (e.deltaX === 0 && typeof e.wheelDeltaY === 'number' && e.wheelDeltaY !== 0 && e.wheelDeltaY % 120 === 0);
      const deltaY = typeof e?.deltaY === 'number' && Number.isFinite(e.deltaY) ? e.deltaY : 0;
      if (!isPinch && !isMouseWheel) {
        // Two-finger trackpad swipe pans the canvas.
        this.pan.x -= (e.deltaX || 0) * scaleX;
        this.pan.y -= deltaY * scaleY;
        this.render();
        return;
      }

      const zoomFactor = deltaY < 0 ? 1.15 : 0.87;
      const newZoom = Math.max(0.4, Math.min(3.0, this.zoom * zoomFactor));

      this.pan.x = mouseX - (mouseX - this.pan.x) * (newZoom / this.zoom);
      this.pan.y = mouseY - (mouseY - this.pan.y) * (newZoom / this.zoom);
      this.zoom = newZoom;

      this.render();
    };
    this.canvas.addEventListener('wheel', this._onCanvasWheel, { passive: false });

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this._onThemeChange = () => this.render();
      document.addEventListener('omni:theme-change', this._onThemeChange);
    }

    this._onCanvasDblClick = () => {
      this.pan = { x: 0, y: 0 };
      this.zoom = 1.0;
      this.selectedBlock = null;
      if (typeof this.onSelect === 'function') this.onSelect(null);
      this.render();
    };
    this.canvas.addEventListener('dblclick', this._onCanvasDblClick);
  }

  loadPreset() {
    return {
      success: false,
      status: 'unavailable',
      validationLevel: 'experimental',
      error: {
        code: 'UNSUPPORTED',
        message:
          'Built-in fixed control and thermal examples were withdrawn; no source-reviewed preset model is available.'
      }
    };
  }

  clearModel() {
    this.blocks = [];
    this.wires = [];
    this.simulationResult = null;
    this._resetTransientInteractions();
    this.selectedBlock = null;
    this.render();
  }

  loadModel(graphData) {
    if (!graphData || typeof graphData !== 'object' || Array.isArray(graphData)) {
      throw new TypeError('A caller-supplied block graph object is required.');
    }
    if (!Array.isArray(graphData.blocks) || graphData.blocks.length < 1 || graphData.blocks.length > 1000) {
      throw new TypeError('The graph must contain between 1 and 1,000 blocks.');
    }
    if (!Array.isArray(graphData.connections) || graphData.connections.length > 10000) {
      throw new TypeError('The graph must contain a connections array with at most 10,000 entries.');
    }

    const supportedTypes = new Set(['source_step', 'source_sine', 'source_constant', 'gain', 'sum', 'pid', 'scope']);
    const ids = new Set();
    const blocks = graphData.blocks.map((block, index) => {
      if (!block || typeof block !== 'object' || Array.isArray(block)) {
        throw new TypeError(`Block ${index + 1} must be an object.`);
      }
      if (typeof block.id !== 'string' || block.id.length < 1 || block.id.length > 128 || ids.has(block.id)) {
        throw new TypeError(`Block ${index + 1} requires a unique ID of 1 to 128 characters.`);
      }
      if (typeof block.type !== 'string' || !supportedTypes.has(block.type)) {
        throw new TypeError(`Block '${block.id}' has an unsupported type.`);
      }
      if (!block.params || typeof block.params !== 'object' || Array.isArray(block.params)) {
        throw new TypeError(`Block '${block.id}' requires a parameter object.`);
      }
      if (block.name !== undefined && (typeof block.name !== 'string' || block.name.length > 160)) {
        throw new TypeError(`Block '${block.id}' name must be a string of at most 160 characters.`);
      }
      if (block.x !== undefined && !Number.isFinite(block.x)) {
        throw new TypeError(`Block '${block.id}' x position must be finite.`);
      }
      if (block.y !== undefined && !Number.isFinite(block.y)) {
        throw new TypeError(`Block '${block.id}' y position must be finite.`);
      }
      if (block.w !== undefined && !Number.isFinite(block.w)) {
        throw new TypeError(`Block '${block.id}' width must be finite.`);
      }
      if (block.h !== undefined && !Number.isFinite(block.h)) {
        throw new TypeError(`Block '${block.id}' height must be finite.`);
      }

      ids.add(block.id);
      const isScope = block.type === 'scope';
      // Missing positions get a deterministic canvas layout only; they do not alter the model.
      const fallbackX = 50 + (index % 4) * 190;
      const fallbackY = 100 + Math.floor(index / 4) * 120;
      const defaultWidth = isScope ? 200 : 150;
      const defaultHeight = isScope ? 130 : 75;
      const minSize = this._minBlockSize(block);
      return {
        id: block.id,
        type: block.type,
        name: block.name || block.type,
        x: block.x ?? fallbackX,
        y: block.y ?? fallbackY,
        w: Math.max(minSize.width, block.w ?? defaultWidth),
        h: Math.max(minSize.height, block.h ?? defaultHeight),
        params: { ...block.params }
      };
    });

    const seenConnections = new Set();
    const wires = graphData.connections.map((connection, index) => {
      if (!connection || typeof connection !== 'object' || Array.isArray(connection)) {
        throw new TypeError(`Connection ${index + 1} must be an object.`);
      }
      if (!ids.has(connection.fromBlock) || !ids.has(connection.toBlock)) {
        throw new TypeError(`Connection ${index + 1} references an unknown block ID.`);
      }
      if (connection.fromBlock === connection.toBlock) {
        throw new TypeError(`Connection ${index + 1} cannot connect a block to itself.`);
      }
      const connectionKey = JSON.stringify([connection.fromBlock, connection.toBlock]);
      if (seenConnections.has(connectionKey)) {
        throw new TypeError(`Connection ${index + 1} duplicates an earlier connection.`);
      }
      seenConnections.add(connectionKey);
      if (connection.midOffsetX !== undefined && !Number.isFinite(connection.midOffsetX)) {
        throw new TypeError(`Connection ${index + 1} horizontal offset must be finite.`);
      }
      if (connection.midOffsetY !== undefined && !Number.isFinite(connection.midOffsetY)) {
        throw new TypeError(`Connection ${index + 1} vertical offset must be finite.`);
      }
      return {
        from: connection.fromBlock,
        to: connection.toBlock,
        ...(connection.midOffsetX !== undefined ? { midOffsetX: connection.midOffsetX } : {}),
        ...(connection.midOffsetY !== undefined ? { midOffsetY: connection.midOffsetY } : {})
      };
    });

    this.blocks = blocks;
    this.wires = wires;
    this.simulationResult = null;
    this._resetTransientInteractions();
    this.selectedBlock = null;
    this.render();
  }

  setSimulationResult(result) {
    if (
      result?.units?.time?.unit !== 's' ||
      result?.units?.time?.dimension !== 'time' ||
      result?.units?.signal?.unit !== '1' ||
      result?.units?.signal?.dimension !== 'dimensionless'
    ) {
      throw new TypeError('Solver result must declare seconds for time and dimensionless signal units.');
    }
    if (!result || !Array.isArray(result.time) || result.time.length < 1 || result.time.length > 1_000_001) {
      throw new TypeError('Solver result requires between 1 and 1,000,001 time samples.');
    }
    if (!result.time.every((time, index) => Number.isFinite(time) && (index === 0 || time > result.time[index - 1]))) {
      throw new TypeError('Solver time samples must be finite and strictly increasing.');
    }
    if (!result.signals || typeof result.signals !== 'object' || Array.isArray(result.signals)) {
      throw new TypeError('Solver result requires signal histories keyed by block ID.');
    }
    for (const [id, values] of Object.entries(result.signals)) {
      if (!Array.isArray(values) || values.length !== result.time.length || !values.every(Number.isFinite)) {
        throw new TypeError(`Solver signal '${id}' must contain one finite value per time sample.`);
      }
    }
    this.simulationResult = result;
    this.render();
  }

  startOscilloscopeAnimation() {
    return {
      success: false,
      status: 'unavailable',
      validationLevel: 'experimental',
      error: {
        code: 'UNSUPPORTED',
        message: 'Continuous scope playback is unavailable; the canvas can display returned solver samples.'
      }
    };
  }

  _palette() {
    const classList = typeof document !== 'undefined' ? document.body?.classList : null;
    const light = Boolean(classList?.contains?.('theme-light'));
    const highContrast = !light && Boolean(classList?.contains?.('theme-high-contrast'));
    if (light) {
      return {
        bg: '#f8fafc',
        grid: '#cbd5e1',
        shadow: 'rgba(15, 23, 42, 0.14)',
        block: '#ffffff',
        scope: '#f1f5f9',
        scopeScreen: '#ffffff',
        blockStroke: '#94a3b8',
        title: '#0f172a',
        muted: '#475569',
        accent: '#0284c7',
        wire: '#0284c7',
        paramText: '#0369a1',
        stripeDefault: '#0284c7',
        stripePid: '#4f46e5',
        stripeScope: '#047857',
        hudBg: 'rgba(255, 255, 255, 0.94)',
        hudStroke: '#cbd5e1'
      };
    }
    if (highContrast) {
      return {
        bg: '#000000',
        grid: '#263244',
        shadow: 'rgba(0, 0, 0, 0.85)',
        block: '#0a0c10',
        scope: '#05070a',
        scopeScreen: '#000000',
        blockStroke: '#64748b',
        title: '#ffffff',
        muted: '#cbd5e1',
        accent: '#6aa8ff',
        wire: '#6aa8ff',
        paramText: '#6aa8ff',
        stripeDefault: '#6aa8ff',
        stripePid: '#c4b5fd',
        stripeScope: '#4ade80',
        hudBg: 'rgba(10, 12, 16, 0.94)',
        hudStroke: '#64748b'
      };
    }
    return {
      bg: '#090e1a',
      grid: '#1e293b',
      shadow: 'rgba(0, 0, 0, 0.6)',
      block: '#162032',
      scope: '#070c18',
      scopeScreen: '#030712',
      blockStroke: '#334155',
      title: '#f8fafc',
      muted: '#94a3b8',
      accent: '#38bdf8',
      wire: '#38bdf8',
      paramText: '#38bdf8',
      stripeDefault: '#38bdf8',
      stripePid: '#818cf8',
      stripeScope: '#10b981',
      hudBg: 'rgba(15, 23, 42, 0.88)',
      hudStroke: '#334155'
    };
  }

  render() {
    const { ctx, canvas } = this;
    if (!ctx || !canvas) return;
    const P = this._palette();
    const { width, height, dpr } = this._logicalSize();

    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    ctx.save();
    ctx.clearRect(0, 0, width, height);

    // Theme-aware Substrate Background
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, width, height);

    // Apply Pan & Zoom Transform
    ctx.translate(this.pan.x, this.pan.y);
    ctx.scale(this.zoom, this.zoom);

    // 1. Engineering Dot Grid
    ctx.fillStyle = P.grid;
    const gridSize = 25;
    const minX = -this.pan.x / this.zoom;
    const maxX = (width - this.pan.x) / this.zoom;
    const minY = -this.pan.y / this.zoom;
    const maxY = (height - this.pan.y) / this.zoom;

    for (let x = Math.floor(minX / gridSize) * gridSize; x < maxX; x += gridSize) {
      for (let y = Math.floor(minY / gridSize) * gridSize; y < maxY; y += gridSize) {
        ctx.fillRect(x, y, 1.8, 1.8);
      }
    }

    // 2. Draw Bezier Signal Wires
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = P.wire;

    for (const wire of this.wires) {
      const geometry = this._wireGeometry(wire);
      if (geometry) {
        const { x1, y1, x2, y2, control1X, control1Y, control2X, control2Y } = geometry;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.bezierCurveTo(control1X, control1Y, control2X, control2Y, x2, y2);
        ctx.stroke();

        // Arrow head indicator
        ctx.fillStyle = P.wire;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - 8, y2 - 4.5);
        ctx.lineTo(x2 - 8, y2 + 4.5);
        ctx.fill();
      }
    }

    if (this.wiringFrom && this.wiringCursor) {
      const wx1 = this.wiringFrom.x + this.wiringFrom.w;
      const wy1 = this.wiringFrom.y + this.wiringFrom.h / 2;
      const wx2 = this.wiringCursor.x;
      const wy2 = this.wiringCursor.y;
      const wdx = Math.abs(wx2 - wx1) * 0.5;
      ctx.save();
      ctx.strokeStyle = P.accent;
      ctx.lineWidth = 2.0;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(wx1, wy1);
      ctx.bezierCurveTo(wx1 + wdx, wy1, wx2 - wdx, wy2, wx2, wy2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Draw only caller-supplied visual blocks and returned simulation samples.
    for (const b of this.blocks) {
      const isSelected = this.selectedBlock && this.selectedBlock.id === b.id;

      // Drop Shadow
      ctx.shadowColor = P.shadow;
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;

      // Block Body Fill
      ctx.fillStyle = b.type === 'scope' ? P.scope : P.block;
      ctx.strokeStyle = isSelected ? P.accent : P.blockStroke;
      ctx.lineWidth = isSelected ? 2.5 : 1.5;

      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(b.x, b.y, b.w, b.h, 6);
      else ctx.rect(b.x, b.y, b.w, b.h);
      ctx.fill();
      ctx.stroke();
      ctx.shadowColor = 'transparent';

      // Top Header Stripe
      ctx.fillStyle = b.type === 'pid' ? P.stripePid : b.type === 'scope' ? P.stripeScope : P.stripeDefault;
      ctx.fillRect(b.x, b.y, b.w, 4);

      // Connection Port Dots (Inputs on left, Outputs on right)
      ctx.fillStyle = P.wire;
      ctx.beginPath();
      ctx.arc(b.x, b.y + b.h / 2, 4.5, 0, 2 * Math.PI);
      ctx.arc(b.x + b.w, b.y + b.h / 2, 4.5, 0, 2 * Math.PI);
      ctx.fill();

      // Block Type Name
      ctx.fillStyle = P.title;
      ctx.font = 'bold 11px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(b.type, b.x + b.w / 2, b.y + 20);

      // Block Instance Label / Subtitle
      ctx.fillStyle = P.muted;
      ctx.font = '10px system-ui';
      ctx.fillText(b.name, b.x + b.w / 2, b.y + 36);

      // Parameter readouts are unitless by this view's explicit signal-graph contract.
      ctx.font = 'bold 9px monospace';
      ctx.fillStyle = P.paramText;
      const numericParams = Object.entries(b.params)
        .filter(([, value]) => Number.isFinite(value))
        .slice(0, 3)
        .map(([key, value]) => `${key}: ${value}`)
        .join('  ');
      if (b.type !== 'scope' && numericParams) {
        ctx.fillText(numericParams, b.x + b.w / 2, b.y + 58);
      }
      if (b.type === 'scope') {
        // Plot only solver samples returned for this caller-supplied scope block.
        const sx = b.x + 10,
          sy = b.y + 44,
          sw = b.w - 20,
          sh = b.h - 52;
        ctx.fillStyle = P.scopeScreen;
        ctx.fillRect(sx, sy, sw, sh);

        // Graticule Grid
        ctx.strokeStyle = P.grid;
        ctx.lineWidth = 1;
        for (let gx = sx; gx <= sx + sw; gx += sw / 5) {
          ctx.beginPath();
          ctx.moveTo(gx, sy);
          ctx.lineTo(gx, sy + sh);
          ctx.stroke();
        }
        for (let gy = sy; gy <= sy + sh; gy += sh / 4) {
          ctx.beginPath();
          ctx.moveTo(sx, gy);
          ctx.lineTo(sx + sw, gy);
          ctx.stroke();
        }

        ctx.fillStyle = P.muted;
        ctx.font = '9px monospace';
        ctx.textAlign = 'center';
        const samples = this.simulationResult?.signals?.[b.id];
        if (Array.isArray(samples) && samples.length > 0) {
          let minValue = samples[0];
          let maxValue = samples[0];
          for (let i = 1; i < samples.length; i++) {
            minValue = Math.min(minValue, samples[i]);
            maxValue = Math.max(maxValue, samples[i]);
          }
          const range = maxValue - minValue || 1;
          const stride = Math.max(1, Math.ceil(samples.length / 512));
          ctx.strokeStyle = P.stripeScope;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let i = 0; i < samples.length; i += stride) {
            const px = sx + (i / Math.max(1, samples.length - 1)) * sw;
            const py = sy + sh - ((samples[i] - minValue) / range) * sh;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          if ((samples.length - 1) % stride !== 0 && samples.length > 1) {
            const last = samples.length - 1;
            ctx.lineTo(sx + sw, sy + sh - ((samples[last] - minValue) / range) * sh);
          }
          ctx.stroke();
          ctx.fillStyle = P.muted;
          ctx.textAlign = 'left';
          ctx.fillText(`Unitless • ${samples.length} returned samples`, sx, sy + sh + 1);
        } else {
          ctx.fillText('No solver result is loaded', sx + sw / 2, sy + sh / 2);
        }
      }
    }

    // Direct-manipulation handles are drawn in the same world coordinates as
    // the hit tests, so they remain visible and grabbable at every zoom level.
    const selectedBlock = this.selectedBlock
      ? this.blocks.find((b) => b.id === this.selectedBlock.id)
      : null;
    if (selectedBlock) {
      const hx = selectedBlock.x + selectedBlock.w;
      const hy = selectedBlock.y + selectedBlock.h;
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = P.block;
      ctx.strokeStyle = P.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(hx - 4, hy - 4, 8, 8);
      ctx.fill();
      ctx.stroke();
    }
    if (!this.wiringFrom) {
      for (const wire of this.wires) {
        const geometry = this._wireGeometry(wire);
        if (!geometry) continue;
        ctx.fillStyle = P.block;
        ctx.strokeStyle = P.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(geometry.midX, geometry.midY, 4, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.restore();

    // Top-Left Header Badge (positioned below centered #viewport-toolbar)
    const hudX = 14;
    const hudY = 48;
    const hudW = Math.min(310, Math.max(200, width - 28));
    const hudH = 48;
    ctx.fillStyle = P.hudBg;
    ctx.strokeStyle = P.hudStroke;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(hudX, hudY, hudW, hudH, 6);
    else ctx.rect(hudX, hudY, hudW, hudH);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = P.accent;
    ctx.font = 'bold 11px system-ui';
    ctx.textAlign = 'left';
    ctx.fillText('Experimental Block Diagram Canvas', hudX + 10, hudY + 18);
    ctx.fillStyle = P.muted;
    ctx.font = '10px monospace';
    const modelStatus =
      this.blocks.length === 0
        ? 'No caller-supplied model is loaded'
        : this.simulationResult
          ? 'Caller model • experimental result loaded'
          : 'Caller model loaded • simulation not run';
    ctx.fillText(`${modelStatus} • Zoom: ${(this.zoom * 100).toFixed(0)}%`, hudX + 10, hudY + 34);
  }
}

window.BlockDiagramUI = BlockDiagramUI;
