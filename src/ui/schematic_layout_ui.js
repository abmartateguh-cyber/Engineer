/**
 * Experimental schematic canvas for layout and process illustration.
 * The plant phase-envelope and column-profile views report unavailable until a validated
 * calculation source and independent reference are configured.
 */

var TactileSpringPhysics =
  typeof window !== 'undefined' && window.TactileSpringPhysics
    ? window.TactileSpringPhysics
    : typeof require !== 'undefined'
      ? (() => {
          try {
            return require('./tactile_spring_physics');
          } catch (e) {
            return null;
          }
        })()
      : null;

class SchematicLayoutUI {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas?.getContext?.('2d') || null;
    this.mode = 'eda'; // 'eda', 'pcb', 'pid', 'vle', 'tray_profile'
    this.drcViolations = [];

    // Tactile Spring Follower for Entity Dragging
    if (TactileSpringPhysics) {
      this.dragSpring = new TactileSpringPhysics.TactileSpringFollower3D({ stiffness: 220.0, damping: 24.0 });
    } else {
      this.dragSpring = null;
    }

    this.dragState = { lastTarget: null };
    this.dragLastTarget = null;

    // Pan & Zoom Camera State
    this.zoom = 1.0;
    this.pan = { x: 0, y: 0 };
    this.isPanning = false;
    this.lastMouse = { x: 0, y: 0 };
    this.cursorCoords = { x: 0, y: 0, nmX: null, nmY: null, mmX: null, mmY: null, canvasX: 0, canvasY: 0 };
    this.hoveredEntity = null;
    this.selectedEntity = null;

    // Layer Visibility
    this.layers = {
      nwell: true,
      psub: true,
      poly: true,
      metal1: true,
      metal2: true,
      vias: true,
      labels: true,
      drc: true,
      topCopper: true,
      groundPour: true,
      silkscreen: true
    };

    // Empty at boot: cells are added explicitly (addComponent or caller
    // ingestion of synthesis results). No PDK timing or area data is
    // configured for caller-supplied cells either.
    this.edaCells = [];

    // Empty at boot: components are added explicitly (addComponent or caller
    // ingestion). No manufacturer or electrical specification data is implied.
    this.pcbComponents = [];

    // Empty at boot: streams are added explicitly (addComponent or caller
    // ingestion). Process conditions are not configured for supplied streams.
    this.pidStreams = [];

    this.init();
  }

  init() {
    if (!this.canvas) return;
    this.onResize();
    this._onResize = () => this.onResize();
    window.addEventListener('resize', this._onResize);
    if (typeof ResizeObserver !== 'undefined') {
      const host = this.canvas.closest?.('.canvas-host') || this.canvas.parentElement;
      if (host) {
        this._resizeObs = new ResizeObserver(() => this.onResize());
        this._resizeObs.observe(host);
      }
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this._onThemeChange = () => this.render();
      document.addEventListener('omni:theme-change', this._onThemeChange);
    }
    this.setupInteractions();
    this.render();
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
      if (this._onCanvasClick) this.canvas.removeEventListener('click', this._onCanvasClick);
    }
    this._resizeObs?.disconnect?.();
    this._resizeObs = null;
    this.isDraggingEntity = false;
    this.draggedEntity = null;
    if (this.dragState) this.dragState.lastTarget = null;
    this.dragLastTarget = null;
    this.isPanning = false;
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

  setMode(mode) {
    this.mode = mode;
    this.pan = { x: 0, y: 0 };
    this.zoom = 1.0;
    this.isDraggingEntity = false;
    this.draggedEntity = null;
    if (this.dragState) this.dragState.lastTarget = null;
    this.dragLastTarget = null;
    this.isPanning = false;
    this.hoveredEntity = null;
    this.selectedEntity = null;
    this.render();
  }

  toggleLayer(layerName) {
    if (this.layers[layerName] !== undefined) {
      this.layers[layerName] = !this.layers[layerName];
      this.render();
    }
  }

  setDRCViolations(violations) {
    this.drcViolations = Array.isArray(violations) ? violations : [];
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

  setupInteractions() {
    this.isDraggingEntity = false;
    this.draggedEntity = null;
    this.dragState = { lastTarget: null };
    this.dragLastTarget = null;
    this.dragOffset = { x: 0, y: 0 };
    this.onSelect = null;
    this.onEntityChange = null;

    this._onCanvasMouseDown = (e) => {
      const { clientX, clientY, worldX, worldY } = this._getPointerMetrics(e);

      // Check if clicking on an entity to drag or select
      this.checkHover(worldX, worldY);
      if (e.button === 0 && this.hoveredEntity && this.hoveredEntity.data) {
        this.isDraggingEntity = true;
        this.draggedEntity = this.hoveredEntity.data;
        this.selectedEntity = this.hoveredEntity;
        this.dragOffset = {
          x: worldX - (this.draggedEntity.x || 0),
          y: worldY - (this.draggedEntity.y || 0)
        };
        if (this.dragSpring) {
          this.dragSpring.setValue(this.draggedEntity.x || 0, this.draggedEntity.y || 0, 0);
          this.dragSpring.setTarget(this.draggedEntity.x || 0, this.draggedEntity.y || 0, 0);
        }
        if (!this.dragState) this.dragState = { lastTarget: null };
        this.dragState.lastTarget = {
          x: Math.round((this.draggedEntity.x || 0) / 10) * 10,
          y: Math.round((this.draggedEntity.y || 0) / 10) * 10
        };
        this.dragLastTarget = this.dragState.lastTarget;
        if (this.onSelect) {
          this.onSelect(this.selectedEntity);
        }
        this.render();
        return;
      }

      this.isPanning = true;
      this.lastMouse = { x: clientX, y: clientY };
    };
    this.canvas.addEventListener('mousedown', this._onCanvasMouseDown);

    this._onMouseMove = (e) => {
      if (!this.isDraggingEntity && !this.isPanning) {
        if (this.canvas.style?.display === 'none' || (e?.target && e.target !== this.canvas)) {
          return;
        }
      }
      const { scaleX, scaleY, clientX, clientY, mouseX, mouseY, worldX, worldY } = this._getPointerMetrics(e);

      // Compute Nanometer / Millimeter Coordinates
      this.cursorCoords = {
        x: mouseX,
        y: mouseY,
        nmX: null,
        nmY: null,
        mmX: null,
        mmY: null,
        canvasX: Number(worldX.toFixed(1)),
        canvasY: Number(worldY.toFixed(1))
      };

      if (this.isDraggingEntity && this.draggedEntity) {
        const targetX = worldX - this.dragOffset.x;
        const targetY = worldY - this.dragOffset.y;
        const snappedX = Math.round(targetX / 10) * 10;
        const snappedY = Math.round(targetY / 10) * 10;
        if (!this.dragState) this.dragState = { lastTarget: null };
        this.dragState.lastTarget = { x: snappedX, y: snappedY };
        this.dragLastTarget = this.dragState.lastTarget;
        if (this.dragSpring) {
          this.dragSpring.setTarget(snappedX, snappedY, 0);
          this.dragSpring.update(0.016);
          const pos = this.dragSpring.getValues();
          this.draggedEntity.x = pos.x;
          this.draggedEntity.y = pos.y;
        } else {
          this.draggedEntity.x += (snappedX - this.draggedEntity.x) * 0.45;
          this.draggedEntity.y += (snappedY - this.draggedEntity.y) * 0.45;
        }
        this.render();
        if (this.onEntityChange) {
          this.onEntityChange(this.selectedEntity);
        }
        return;
      }

      if (this.isPanning) {
        const dx = (clientX - this.lastMouse.x) * scaleX;
        const dy = (clientY - this.lastMouse.y) * scaleY;
        this.pan.x += dx;
        this.pan.y += dy;
        this.lastMouse = { x: clientX, y: clientY };
        this.render();
      }

      this.checkHover(worldX, worldY);
    };
    window.addEventListener('mousemove', this._onMouseMove);

    this._onMouseUp = () => {
      if (this.isDraggingEntity) {
        this.isDraggingEntity = false;
        if (this.draggedEntity) {
          const lastTarget = this.dragState?.lastTarget || this.dragLastTarget;
          if (lastTarget && Number.isFinite(lastTarget.x) && Number.isFinite(lastTarget.y)) {
            this.draggedEntity.x = Math.round(lastTarget.x / 10) * 10;
            this.draggedEntity.y = Math.round(lastTarget.y / 10) * 10;
          } else {
            this.draggedEntity.x = Math.round(this.draggedEntity.x / 10) * 10;
            this.draggedEntity.y = Math.round(this.draggedEntity.y / 10) * 10;
          }
        }
        this.draggedEntity = null;
        if (this.dragState) this.dragState.lastTarget = null;
        this.dragLastTarget = null;
        this.render();
        if (this.onEntityChange) {
          this.onEntityChange(this.selectedEntity);
        }
      }
      this.isPanning = false;
    };
    window.addEventListener('mouseup', this._onMouseUp);

    this._onBlur = () => {
      this.isDraggingEntity = false;
      this.draggedEntity = null;
      if (this.dragState) this.dragState.lastTarget = null;
      this.dragLastTarget = null;
      this.isPanning = false;
    };
    window.addEventListener('blur', this._onBlur);

    this._onCanvasWheel = (e) => {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      const { scaleX, scaleY, mouseX, mouseY } = this._getPointerMetrics(e);
      const isPinch = Boolean(e.ctrlKey || e.metaKey);
      const hasDeltaX = typeof e.deltaX === 'number' && Number.isFinite(e.deltaX);
      const isMouseWheel =
        !hasDeltaX ||
        e.deltaMode === 1 ||
        (e.deltaX === 0 && typeof e.wheelDeltaY === 'number' && e.wheelDeltaY !== 0 && e.wheelDeltaY % 120 === 0);
      if (!isPinch && !isMouseWheel) {
        // Two-finger trackpad swipe pans the canvas.
        this.pan.x -= e.deltaX * scaleX;
        this.pan.y -= (Number.isFinite(e.deltaY) ? e.deltaY : 0) * scaleY;
        this.render();
        return;
      }

      const deltaY = typeof e.deltaY === 'number' && Number.isFinite(e.deltaY) ? e.deltaY : 0;
      const zoomFactor = deltaY < 0 ? 1.15 : 0.87;
      const newZoom = Math.max(0.3, Math.min(6.0, this.zoom * zoomFactor));

      this.pan.x = mouseX - (mouseX - this.pan.x) * (newZoom / this.zoom);
      this.pan.y = mouseY - (mouseY - this.pan.y) * (newZoom / this.zoom);
      this.zoom = newZoom;

      this.render();
    };
    this.canvas.addEventListener('wheel', this._onCanvasWheel, { passive: false });

    this._onCanvasDblClick = () => {
      this.pan = { x: 0, y: 0 };
      this.zoom = 1.0;
      this.selectedEntity = null;
      if (this.onSelect) this.onSelect(null);
      this.render();
    };
    this.canvas.addEventListener('dblclick', this._onCanvasDblClick);

    this._onCanvasClick = () => {
      if (!this.isDraggingEntity) {
        if (this.hoveredEntity) {
          this.selectedEntity = this.hoveredEntity;
          if (this.onSelect) this.onSelect(this.selectedEntity);
          this.render();
        } else {
          this.selectedEntity = null;
          if (this.onSelect) this.onSelect(null);
          this.render();
        }
      }
    };
    this.canvas.addEventListener('click', this._onCanvasClick);
  }

  _nextUniqueId(list, prefix, startNumber = 1) {
    const existing = new Set((Array.isArray(list) ? list : []).map((item) => item?.id));
    let n = Math.max(startNumber, (Array.isArray(list) ? list.length : 0) + startNumber);
    while (existing.has(`${prefix}${n}`)) {
      n++;
    }
    return `${prefix}${n}`;
  }

  addComponent(type, options = {}) {
    let newEntity = null;
    if (this.mode === 'eda') {
      const id = this._nextUniqueId(this.edaCells, 'c', 1);
      const idx = this.edaCells.length;
      const cell = {
        id,
        name: type || 'Logic Cell Example',
        x: Math.round(((-this.pan.x + 200) / this.zoom + (idx % 5) * 35) / 10) * 10,
        y: Math.round(((-this.pan.y + 150) / this.zoom + (idx % 3) * 35) / 10) * 10,
        w: 110,
        h: 220,
        type: 'Synthetic logic-cell shape',
        delay: null,
        area: null
      };
      this.edaCells.push(cell);
      newEntity = { type: 'cell', data: cell };
    } else if (this.mode === 'pcb') {
      const id = this._nextUniqueId(this.pcbComponents, 'U', 1);
      const idx = this.pcbComponents.length;
      const comp = {
        id,
        name: `${id}: ${type || 'IC Package'}`,
        x: Math.round(((-this.pan.x + 200) / this.zoom + (idx % 5) * 35) / 10) * 10,
        y: Math.round(((-this.pan.y + 150) / this.zoom + (idx % 3) * 35) / 10) * 10,
        w: 70,
        h: 70,
        type: type || 'SMD IC',
        net: 'not configured',
        val: 'not configured'
      };
      this.pcbComponents.push(comp);
      newEntity = { type: 'pcb', data: comp };
    } else if (this.mode === 'pid') {
      const id = this._nextUniqueId(this.pidStreams, 'ST-', 101);
      const stream = {
        id,
        name: type || 'Product Stream',
        x: Math.round((-this.pan.x + 200) / this.zoom / 10) * 10,
        y: Math.round((-this.pan.y + 150) / this.zoom / 10) * 10,
        temp: 'not configured',
        press: 'not configured',
        flow: 'not configured',
        phase: 'unspecified'
      };
      this.pidStreams.push(stream);
      newEntity = { type: 'stream', data: stream };
    }

    if (newEntity) {
      this.selectedEntity = newEntity;
      this.render();
      if (this.onSelect) {
        this.onSelect(this.selectedEntity);
      }
    }
    return newEntity;
  }

  deleteSelected() {
    if (!this.selectedEntity || !this.selectedEntity.data) return false;
    const target = this.selectedEntity.data;
    if (this.mode === 'eda') {
      const idx = this.edaCells.findIndex((c) => c.id === target.id);
      if (idx !== -1) this.edaCells.splice(idx, 1);
    } else if (this.mode === 'pcb') {
      const idx = this.pcbComponents.findIndex((c) => c.id === target.id);
      if (idx !== -1) this.pcbComponents.splice(idx, 1);
    } else if (this.mode === 'pid') {
      const idx = this.pidStreams.findIndex((s) => s.id === target.id);
      if (idx !== -1) this.pidStreams.splice(idx, 1);
    }
    this.selectedEntity = null;
    this.hoveredEntity = null;
    this.render();
    if (this.onSelect) {
      this.onSelect(null);
    }
    return true;
  }

  clearAll() {
    this.edaCells = [];
    this.pcbComponents = [];
    this.pidStreams = [];
    this.selectedEntity = null;
    this.hoveredEntity = null;
    this.draggedEntity = null;
    this.isDraggingEntity = false;
    if (this.dragState) this.dragState.lastTarget = null;
    this.dragLastTarget = null;
    this.render();
    if (this.onSelect) {
      this.onSelect(null);
    }
    return true;
  }

  updateSelectedEntity(properties) {
    if (!this.selectedEntity || !this.selectedEntity.data || !properties) return;
    const d = this.selectedEntity.data;
    if (properties.name !== undefined) d.name = properties.name;
    if (properties.type !== undefined) d.type = properties.type;
    if (properties.x !== undefined && Number.isFinite(Number(properties.x))) d.x = Number(properties.x);
    if (properties.y !== undefined && Number.isFinite(Number(properties.y))) d.y = Number(properties.y);
    if (properties.w !== undefined && Number.isFinite(Number(properties.w)) && Number(properties.w) > 0) {
      d.w = Number(properties.w);
    }
    if (properties.h !== undefined && Number.isFinite(Number(properties.h)) && Number(properties.h) > 0) {
      d.h = Number(properties.h);
    }
    if (properties.delay !== undefined) d.delay = properties.delay;
    if (properties.area !== undefined) d.area = properties.area;
    if (properties.net !== undefined) d.net = properties.net;
    if (properties.val !== undefined) d.val = properties.val;
    if (properties.temp !== undefined) d.temp = properties.temp;
    if (properties.press !== undefined) d.press = properties.press;
    if (properties.flow !== undefined) d.flow = properties.flow;
    if (properties.phase !== undefined) d.phase = properties.phase;
    this.render();
    if (this.onEntityChange) {
      this.onEntityChange(this.selectedEntity);
    }
  }

  checkHover(wx, wy) {
    let hit = null;

    if (this.mode === 'eda') {
      for (let i = this.edaCells.length - 1; i >= 0; i--) {
        const cell = this.edaCells[i];
        if (wx >= cell.x && wx <= cell.x + cell.w && wy >= cell.y && wy <= cell.y + cell.h) {
          hit = { type: 'cell', data: cell };
          break;
        }
      }
      if (!hit && this.layers.drc && Array.isArray(this.drcViolations)) {
        for (let i = this.drcViolations.length - 1; i >= 0; i--) {
          const v = this.drcViolations[i];
          if (
            v?.location &&
            Number.isFinite(v.location.x) &&
            Number.isFinite(v.location.y) &&
            wx >= v.location.x &&
            wx <= v.location.x + 40 &&
            wy >= v.location.y &&
            wy <= v.location.y + 40
          ) {
            hit = { type: 'drc', data: v };
            break;
          }
        }
      }
    } else if (this.mode === 'pcb') {
      for (let i = this.pcbComponents.length - 1; i >= 0; i--) {
        const comp = this.pcbComponents[i];
        if (wx >= comp.x && wx <= comp.x + comp.w && wy >= comp.y && wy <= comp.y + comp.h) {
          hit = { type: 'pcb', data: comp };
          break;
        }
      }
    } else if (this.mode === 'pid') {
      for (let i = this.pidStreams.length - 1; i >= 0; i--) {
        const stream = this.pidStreams[i];
        if (Math.abs(wx - stream.x) < 45 && Math.abs(wy - stream.y) < 20) {
          hit = { type: 'stream', data: stream };
          break;
        }
      }
    }

    if (this.hoveredEntity !== hit) {
      this.hoveredEntity = hit;
      this.render();
    }
  }

  _palette() {
    const classList = typeof document !== 'undefined' ? document.body?.classList : null;
    const light = Boolean(classList?.contains?.('theme-light'));
    const highContrast = !light && Boolean(classList?.contains?.('theme-high-contrast'));
    if (light) {
      return {
        bg: '#f8fafc',
        pcbBg: '#ecfdf5',
        grid: '#cbd5e1',
        text: '#0f172a',
        muted: '#475569',
        accent: '#0284c7',
        railFill: 'rgba(2, 132, 199, 0.22)',
        nwellFill: 'rgba(225, 29, 72, 0.14)',
        nwellStroke: '#be123c',
        psubFill: 'rgba(5, 150, 105, 0.14)',
        psubStroke: '#047857',
        cellStroke: '#334155',
        polyFill: 'rgba(202, 138, 4, 0.72)',
        metal1Fill: 'rgba(2, 132, 199, 0.55)',
        metal2Fill: 'rgba(124, 58, 237, 0.5)',
        viaFill: '#ffffff',
        viaStroke: '#334155',
        drc: '#dc2626',
        boardFill: '#ecfdf5',
        boardStroke: '#047857',
        pourHatch: 'rgba(4, 120, 87, 0.14)',
        diffPairA: '#0284c7',
        diffPairB: '#2563eb',
        powerTrace: '#b45309',
        solderPad: '#cbd5e1',
        solderPadStroke: '#475569',
        bodyBga: '#e2e8f0',
        bodyQfn: '#ffffff',
        bodyOther: '#f1f5f9',
        componentStroke: '#334155',
        pin1Dot: '#0f172a',
        silkscreen: '#0f172a',
        testPointPad: '#d97706',
        testPointDrill: '#ecfdf5',
        vesselFill: '#ffffff',
        vesselStroke: '#0284c7',
        trayStroke: '#64748b',
        trayLiquid: 'rgba(2, 132, 199, 0.15)',
        equipFill: '#e2e8f0',
        equipBaffle: '#64748b',
        reboilerStroke: '#dc2626',
        streamFlagBg: 'rgba(255, 255, 255, 0.94)',
        streamFlagHoverBg: 'rgba(2, 132, 199, 0.16)',
        streamFlagStroke: '#94a3b8',
        streamDot: '#64748b',
        plotBg: '#ffffff',
        plotAxis: '#cbd5e1',
        plotTitle: '#0f172a',
        plotSubtitle: '#475569',
        hudBg: 'rgba(255, 255, 255, 0.94)',
        hudStroke: '#cbd5e1',
        tooltipBg: 'rgba(255, 255, 255, 0.96)',
        tooltipPcb: '#b45309'
      };
    }
    if (highContrast) {
      return {
        bg: '#000000',
        pcbBg: '#021a12',
        grid: '#222b3a',
        text: '#ffffff',
        muted: '#cbd5e1',
        accent: '#6aa8ff',
        railFill: 'rgba(106, 168, 255, 0.45)',
        nwellFill: 'rgba(251, 113, 133, 0.25)',
        nwellStroke: '#fb7185',
        psubFill: 'rgba(74, 222, 128, 0.22)',
        psubStroke: '#4ade80',
        cellStroke: '#94a3b8',
        polyFill: 'rgba(253, 224, 71, 0.9)',
        metal1Fill: 'rgba(106, 168, 255, 0.8)',
        metal2Fill: 'rgba(196, 181, 253, 0.72)',
        viaFill: '#ffffff',
        viaStroke: '#000000',
        drc: '#ff4d6d',
        boardFill: '#042f24',
        boardStroke: '#fde047',
        pourHatch: 'rgba(253, 224, 71, 0.16)',
        diffPairA: '#6aa8ff',
        diffPairB: '#93c5fd',
        powerTrace: '#fbbf24',
        solderPad: '#e2e8f0',
        solderPadStroke: '#fde047',
        bodyBga: '#0a0c10',
        bodyQfn: '#12161f',
        bodyOther: '#161b26',
        componentStroke: '#fde047',
        pin1Dot: '#ffffff',
        silkscreen: '#ffffff',
        testPointPad: '#fde047',
        testPointDrill: '#000000',
        vesselFill: '#0a0c10',
        vesselStroke: '#6aa8ff',
        trayStroke: '#64748b',
        trayLiquid: 'rgba(106, 168, 255, 0.22)',
        equipFill: '#12161f',
        equipBaffle: '#94a3b8',
        reboilerStroke: '#fb7185',
        streamFlagBg: 'rgba(10, 12, 16, 0.94)',
        streamFlagHoverBg: 'rgba(106, 168, 255, 0.28)',
        streamFlagStroke: '#94a3b8',
        streamDot: '#cbd5e1',
        plotBg: '#000000',
        plotAxis: '#64748b',
        plotTitle: '#ffffff',
        plotSubtitle: '#cbd5e1',
        hudBg: 'rgba(10, 12, 16, 0.94)',
        hudStroke: '#64748b',
        tooltipBg: 'rgba(10, 12, 16, 0.96)',
        tooltipPcb: '#fde047'
      };
    }
    return {
      bg: '#070b14',
      pcbBg: '#022c22',
      grid: '#111827',
      text: '#f8fafc',
      muted: '#94a3b8',
      accent: '#38bdf8',
      railFill: 'rgba(56, 189, 248, 0.45)',
      nwellFill: 'rgba(225, 29, 72, 0.22)',
      nwellStroke: '#e11d48',
      psubFill: 'rgba(5, 150, 105, 0.22)',
      psubStroke: '#059669',
      cellStroke: '#334155',
      polyFill: 'rgba(234, 179, 8, 0.85)',
      metal1Fill: 'rgba(56, 189, 248, 0.75)',
      metal2Fill: 'rgba(168, 85, 247, 0.65)',
      viaFill: '#ffffff',
      viaStroke: null,
      drc: '#f43f5e',
      boardFill: '#064e3b',
      boardStroke: '#eab308',
      pourHatch: 'rgba(234, 179, 8, 0.12)',
      diffPairA: '#38bdf8',
      diffPairB: '#60a5fa',
      powerTrace: '#f59e0b',
      solderPad: '#cbd5e1',
      solderPadStroke: '#eab308',
      bodyBga: '#1e293b',
      bodyQfn: '#0f172a',
      bodyOther: '#1c1917',
      componentStroke: '#eab308',
      pin1Dot: '#ffffff',
      silkscreen: '#ffffff',
      testPointPad: '#eab308',
      testPointDrill: '#064e3b',
      vesselFill: '#0f172a',
      vesselStroke: '#38bdf8',
      trayStroke: '#334155',
      trayLiquid: 'rgba(56, 189, 248, 0.15)',
      equipFill: '#1e293b',
      equipBaffle: '#64748b',
      reboilerStroke: '#ef4444',
      streamFlagBg: 'rgba(15, 23, 42, 0.9)',
      streamFlagHoverBg: 'rgba(56, 189, 248, 0.25)',
      streamFlagStroke: '#475569',
      streamDot: '#94a3b8',
      plotBg: '#070b14',
      plotAxis: '#334155',
      plotTitle: '#cbd5e1',
      plotSubtitle: '#94a3b8',
      hudBg: 'rgba(15, 23, 42, 0.85)',
      hudStroke: '#334155',
      tooltipBg: 'rgba(15, 23, 42, 0.95)',
      tooltipPcb: '#eab308'
    };
  }

  _renderEmptyCanvasState() {
    const { ctx } = this;
    if (!ctx) return;
    const P = this._palette();
    const { width, height } = this._logicalSize();
    const zoom = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 1;
    const panX = Number.isFinite(this.pan?.x) ? this.pan.x : 0;
    const panY = Number.isFinite(this.pan?.y) ? this.pan.y : 0;
    const minX = -panX / zoom;
    const maxX = (width - panX) / zoom;
    const minY = -panY / zoom;
    const maxY = (height - panY) / zoom;

    // Drafting grid over the visible canvas area.
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1 / zoom;
    const gridPitch = 40;
    for (let x = Math.floor(minX / gridPitch) * gridPitch; x < maxX; x += gridPitch) {
      ctx.beginPath();
      ctx.moveTo(x, minY);
      ctx.lineTo(x, maxY);
      ctx.stroke();
    }
    for (let y = Math.floor(minY / gridPitch) * gridPitch; y < maxY; y += gridPitch) {
      ctx.beginPath();
      ctx.moveTo(minX, y);
      ctx.lineTo(maxX, y);
      ctx.stroke();
    }

    if (typeof ctx.fillText === 'function') {
      if (typeof ctx.save === 'function') ctx.save();
      ctx.fillStyle = P.text;
      ctx.font = 'bold 14px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('Empty canvas — run synthesis/place or add a component', (minX + maxX) / 2, (minY + maxY) / 2);
      if (typeof ctx.restore === 'function') ctx.restore();
    }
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
    ctx.fillStyle = this.mode === 'pcb' ? P.pcbBg : P.bg;
    ctx.fillRect(0, 0, width, height);

    // Apply Pan & Zoom Transform
    ctx.translate(this.pan.x, this.pan.y);
    ctx.scale(this.zoom, this.zoom);

    if (this.mode === 'eda') {
      this.renderEdaLayout();
    } else if (this.mode === 'pcb') {
      this.renderPCBLayout();
    } else if (this.mode === 'pid') {
      this.renderPlantPID();
    } else if (this.mode === 'vle') {
      this.renderVLEPhaseEnvelope();
    } else if (this.mode === 'tray_profile') {
      this.renderColumnTrayProfile();
    }

    ctx.restore();

    // Render foreground HUD with display coordinates, layer controls, and selection details.
    this.renderHUD();
  }

  // =========================================================================
  // 1. Synthetic silicon layout example; no PDK or physical scale is configured.
  // =========================================================================

  renderEdaLayout() {
    const { ctx } = this;
    const P = this._palette();
    const { width, height } = this._logicalSize();

    if (!Array.isArray(this.edaCells) || this.edaCells.length === 0) {
      this._renderEmptyCanvasState();
      return;
    }

    // Nanometer Fine Grid
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1 / this.zoom;
    const gridPitch = 40;
    const minX = -this.pan.x / this.zoom;
    const maxX = (width - this.pan.x) / this.zoom;
    const minY = -this.pan.y / this.zoom;
    const maxY = (height - this.pan.y) / this.zoom;

    for (let x = Math.floor(minX / gridPitch) * gridPitch; x < maxX; x += gridPitch) {
      ctx.beginPath();
      ctx.moveTo(x, minY);
      ctx.lineTo(x, maxY);
      ctx.stroke();
    }
    for (let y = Math.floor(minY / gridPitch) * gridPitch; y < maxY; y += gridPitch) {
      ctx.beginPath();
      ctx.moveTo(minX, y);
      ctx.lineTo(maxX, y);
      ctx.stroke();
    }

    // Decorative power and ground rail shapes; voltage and PDK are not configured.
    if (this.layers.metal1) {
      ctx.fillStyle = P.railFill;
      ctx.fillRect(40, 60, 900, 36);
      ctx.fillStyle = P.accent;
      ctx.font = 'bold 12px monospace';
      ctx.fillText('Synthetic Power Rail Example (Metal 1)', 60, 82);

      ctx.fillStyle = P.railFill;
      ctx.fillRect(40, 420, 900, 36);
      ctx.fillStyle = P.accent;
      ctx.fillText('Synthetic Ground Rail Example (Metal 1)', 60, 442);
    }

    // Illustrative layer shapes for synthetic cell geometry.
    for (const c of this.edaCells) {
      const isSelected = this.selectedEntity && this.selectedEntity.data.id === c.id;

      if (this.layers.nwell) {
        ctx.fillStyle = P.nwellFill;
        ctx.fillRect(c.x, c.y, c.w, c.h * 0.48);
        ctx.strokeStyle = P.nwellStroke;
        ctx.lineWidth = 1;
        ctx.strokeRect(c.x, c.y, c.w, c.h * 0.48);
      }

      if (this.layers.psub) {
        ctx.fillStyle = P.psubFill;
        ctx.fillRect(c.x, c.y + c.h * 0.52, c.w, c.h * 0.48);
        ctx.strokeStyle = P.psubStroke;
        ctx.lineWidth = 1;
        ctx.strokeRect(c.x, c.y + c.h * 0.52, c.w, c.h * 0.48);
      }

      ctx.strokeStyle = isSelected ? P.accent : P.cellStroke;
      ctx.lineWidth = isSelected ? 2.5 : 1;
      ctx.strokeRect(c.x, c.y, c.w, c.h);

      if (this.layers.poly) {
        ctx.fillStyle = P.polyFill;
        for (let gx = c.x + 20; gx < c.x + c.w - 15; gx += 24) {
          ctx.fillRect(gx, c.y + 12, 10, c.h - 24);
        }
      }

      if (this.layers.metal1) {
        ctx.fillStyle = P.metal1Fill;
        ctx.fillRect(c.x + 12, c.y + 50, c.w - 24, 16);
        ctx.fillRect(c.x + 12, c.y + c.h - 66, c.w - 24, 16);
      }

      if (this.layers.metal2) {
        ctx.fillStyle = P.metal2Fill;
        ctx.fillRect(c.x + c.w / 2 - 8, c.y + 20, 16, c.h - 40);
      }

      if (this.layers.vias) {
        ctx.fillStyle = P.viaFill;
        const viaPoints = [
          { x: c.x + 22, y: c.y + 54 },
          { x: c.x + 46, y: c.y + 54 },
          { x: c.x + 22, y: c.y + c.h - 62 },
          { x: c.x + 46, y: c.y + c.h - 62 }
        ];
        viaPoints.forEach((p) => {
          ctx.fillRect(p.x, p.y, 8, 8);
          if (P.viaStroke) {
            ctx.strokeStyle = P.viaStroke;
            ctx.lineWidth = 1;
            ctx.strokeRect(p.x, p.y, 8, 8);
          }
        });
      }

      if (this.layers.labels) {
        ctx.save();
        if (typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
          ctx.beginPath();
          ctx.rect(c.x + 4, c.y + 4, Math.max(0, c.w - 8), Math.max(0, c.h - 8));
          ctx.clip();
        }
        ctx.fillStyle = isSelected ? P.accent : P.text;
        ctx.font = 'bold 11px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(c.name, c.x + 10, c.y + 24);
        ctx.restore();
      }
    }

    // DRC Violations
    if (this.layers.drc && Array.isArray(this.drcViolations) && this.drcViolations.length > 0) {
      for (const v of this.drcViolations) {
        if (!v?.location || !Number.isFinite(v.location.x) || !Number.isFinite(v.location.y)) continue;
        ctx.strokeStyle = P.drc;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(v.location.x, v.location.y, 45, 45);
        ctx.setLineDash([]);
        ctx.fillStyle = P.drc;
        ctx.font = 'bold 10px monospace';
        ctx.fillText(`[Screening] ${v.type || 'DRC'}`, v.location.x, v.location.y - 6);
      }
    }
  }

  // =========================================================================
  // 2. Experimental multi-layer PCB layout example
  // =========================================================================

  renderPCBLayout() {
    const { ctx } = this;
    const P = this._palette();

    if (!Array.isArray(this.pcbComponents) || this.pcbComponents.length === 0) {
      this._renderEmptyCanvasState();
      return;
    }

    // Decorative board outline; physical dimensions and stackup are not configured.
    const bx = 40,
      by = 60,
      bw = 800,
      bh = 420;
    ctx.fillStyle = P.boardFill; // Illustrative board color
    ctx.strokeStyle = P.boardStroke; // Illustrative outline color
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 14);
    ctx.fill();
    ctx.stroke();

    // Ground Copper Pour Hatching (GND polygon plane)
    ctx.strokeStyle = P.pourHatch;
    ctx.lineWidth = 1;
    for (let x = bx + 20; x < bx + bw - 20; x += 15) {
      ctx.beginPath();
      ctx.moveTo(x, by + 10);
      ctx.lineTo(x, by + bh - 10);
      ctx.stroke();
    }

    // High-Speed 90-Ohm Differential Pairs (USB-C to SoC) with length matching meanders
    ctx.strokeStyle = P.diffPairA;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(150, 220);
    ctx.lineTo(190, 220);
    // Serpentine meanders for impedance matching
    ctx.lineTo(195, 205);
    ctx.lineTo(205, 205);
    ctx.lineTo(210, 220);
    ctx.lineTo(260, 220);
    ctx.stroke();

    ctx.strokeStyle = P.diffPairB;
    ctx.beginPath();
    ctx.moveTo(150, 230);
    ctx.lineTo(190, 230);
    ctx.lineTo(195, 215);
    ctx.lineTo(205, 215);
    ctx.lineTo(210, 230);
    ctx.lineTo(260, 230);
    ctx.stroke();

    // High Current Power Traces (VBAT / 3.3V)
    ctx.strokeStyle = P.powerTrace;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(400, 230);
    ctx.lineTo(460, 230);
    ctx.stroke();

    // Draw SMT Components
    for (const comp of this.pcbComponents) {
      const isSelected = this.selectedEntity && this.selectedEntity.data.id === comp.id;

      // Decorative pads for illustrative package shapes
      if (comp.type.includes('Cap') || comp.type.includes('Choke') || comp.type.includes('Antenna')) {
        const padW = 6,
          padH = comp.h;
        ctx.fillStyle = P.solderPad; // Silver/tin solder
        ctx.strokeStyle = P.solderPadStroke;
        ctx.lineWidth = 1;
        // Left & Right solder fillet pads
        ctx.fillRect(comp.x - padW, comp.y, padW, padH);
        ctx.strokeRect(comp.x - padW, comp.y, padW, padH);
        ctx.fillRect(comp.x + comp.w, comp.y, padW, padH);
        ctx.strokeRect(comp.x + comp.w, comp.y, padW, padH);
      }

      // Component Body
      ctx.fillStyle = comp.type.includes('BGA') ? P.bodyBga : comp.type.includes('QFN') ? P.bodyQfn : P.bodyOther;
      ctx.strokeStyle = isSelected ? P.accent : P.componentStroke;
      ctx.lineWidth = isSelected ? 2.5 : 1.5;

      ctx.beginPath();
      ctx.roundRect(comp.x, comp.y, comp.w, comp.h, 4);
      ctx.fill();
      ctx.stroke();

      // Pin 1 Index Dot (Silkscreen dot in top-left corner)
      if (comp.type.includes('BGA') || comp.type.includes('QFN') || comp.type.includes('IC')) {
        ctx.fillStyle = P.pin1Dot;
        ctx.beginPath();
        ctx.arc(comp.x + 8, comp.y + 8, 2.2, 0, 2 * Math.PI);
        ctx.fill();
      }

      // BGA Pin Array Dots with Center Thermal Ground Array
      if (comp.type.includes('BGA')) {
        ctx.fillStyle = P.componentStroke;
        for (let px = comp.x + 12; px < comp.x + comp.w - 10; px += 14) {
          for (let py = comp.y + 12; py < comp.y + comp.h - 10; py += 14) {
            ctx.beginPath();
            ctx.arc(px, py, 2.2, 0, 2 * Math.PI);
            ctx.fill();
          }
        }
        // Center ground thermal vias
        ctx.fillStyle = P.accent;
        for (let gx = comp.x + comp.w / 2 - 12; gx <= comp.x + comp.w / 2 + 12; gx += 12) {
          for (let gy = comp.y + comp.h / 2 - 12; gy <= comp.y + comp.h / 2 + 12; gy += 12) {
            ctx.beginPath();
            ctx.arc(gx, gy, 1.8, 0, 2 * Math.PI);
            ctx.fill();
          }
        }
      }

      // Silkscreen RefDes Label
      ctx.fillStyle = isSelected ? P.accent : P.silkscreen;
      ctx.font = 'bold 11px system-ui';
      ctx.fillText(comp.id, comp.x + 6, comp.y - 6);
    }

    // High-Precision Gold Annular Test Points (TP1, TP2)
    const testPoints = [
      { id: 'TP1 (VDD_CORE)', x: 430, y: 160 },
      { id: 'TP2 (GND_SENSE)', x: 430, y: 280 }
    ];
    testPoints.forEach((tp) => {
      ctx.fillStyle = P.testPointPad; // Gold Pad
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = P.testPointDrill; // Drill Hole
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, 2.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = P.muted;
      ctx.font = '9px monospace';
      ctx.fillText(tp.id, tp.x + 7, tp.y + 3);
    });
  }

  // =========================================================================
  // 3. Illustrative plant process diagram; no standard compliance is assessed.
  // =========================================================================

  renderPlantPID() {
    const { ctx } = this;
    const P = this._palette();

    if (!Array.isArray(this.pidStreams) || this.pidStreams.length === 0) {
      this._renderEmptyCanvasState();
      return;
    }

    const colX = 260,
      colY = 90,
      colW = 90,
      colH = 340;
    const colR = colW / 2;

    // 1. Column Vessel with 2:1 Semi-Elliptical Dished Heads
    ctx.fillStyle = P.vesselFill;
    ctx.strokeStyle = P.vesselStroke;
    ctx.lineWidth = 2.5;

    ctx.beginPath();
    // Top elliptical head
    ctx.ellipse(colX + colR, colY + 18, colR, 18, 0, Math.PI, 0, false);
    // Right wall
    ctx.lineTo(colX + colW, colY + colH - 18);
    // Bottom elliptical head
    ctx.ellipse(colX + colR, colY + colH - 18, colR, 18, 0, 0, Math.PI, false);
    // Left wall
    ctx.lineTo(colX, colY + 18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Column Identification Text
    ctx.fillStyle = P.text;
    ctx.font = 'bold 12px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('CRUDE TOWER', colX + colR, colY + 44);
    ctx.font = '10px monospace';
    ctx.fillStyle = P.accent;
    ctx.fillText('V-101 (30 Trays)', colX + colR, colY + 60);

    // 2. Internal Fractionation Trays with Downcomers & Active Bubbling Decks
    ctx.strokeStyle = P.trayStroke;
    ctx.lineWidth = 1.2;
    let trayIdx = 0;
    for (let y = colY + 76; y < colY + colH - 35; y += 15) {
      trayIdx++;
      ctx.beginPath();
      if (trayIdx % 2 === 0) {
        // Left-to-right tray with right downcomer
        ctx.moveTo(colX + 8, y);
        ctx.lineTo(colX + colW - 14, y);
        ctx.lineTo(colX + colW - 14, y + 8);
      } else {
        // Right-to-left tray with left downcomer
        ctx.moveTo(colX + colW - 8, y);
        ctx.lineTo(colX + 14, y);
        ctx.lineTo(colX + 14, y + 8);
      }
      ctx.stroke();

      // Liquid level on tray
      ctx.fillStyle = P.trayLiquid;
      ctx.fillRect(colX + 10, y - 4, colW - 20, 4);
    }

    // 3. Crude Feed Line (Stream ST-101) with Flow Direction Arrow
    ctx.strokeStyle = P.powerTrace;
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(40, 240);
    ctx.lineTo(colX, 240);
    ctx.stroke();

    // Feed Flow Arrow
    ctx.fillStyle = P.powerTrace;
    ctx.beginPath();
    ctx.moveTo(colX - 8, 240);
    ctx.lineTo(colX - 18, 235);
    ctx.lineTo(colX - 18, 245);
    ctx.closePath();
    ctx.fill();

    // Feed Nozzle Flange & Dot
    ctx.fillStyle = P.accent;
    ctx.beginPath();
    ctx.arc(colX, 240, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // 4. Overhead Vapor Line & Condenser E-101
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(colX + colR, colY);
    ctx.lineTo(colX + colR, colY - 45);
    ctx.lineTo(colX + colW + 160, colY - 45);
    ctx.stroke();

    // Condenser E-101 Symbol
    const condX = colX + colW + 160,
      condY = colY - 45;
    ctx.fillStyle = P.equipFill;
    ctx.beginPath();
    ctx.arc(condX, condY, 26, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    // Internal Shell & Tube Baffle Lines
    ctx.strokeStyle = P.equipBaffle;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(condX - 18, condY - 10);
    ctx.lineTo(condX + 18, condY - 10);
    ctx.moveTo(condX - 18, condY);
    ctx.lineTo(condX + 18, condY);
    ctx.moveTo(condX - 18, condY + 10);
    ctx.lineTo(condX + 18, condY + 10);
    ctx.stroke();
    ctx.fillStyle = P.accent;
    ctx.font = 'bold 11px system-ui';
    ctx.fillText('E-101', condX, condY - 14);

    // 5. Overhead Reflux Drum D-101 (Horizontal Vessel with 2:1 heads)
    const drumX = condX,
      drumY = condY + 70,
      drumW = 56,
      drumH = 26;
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(condX, condY + 26);
    ctx.lineTo(drumX, drumY - drumH / 2);
    ctx.stroke();

    ctx.fillStyle = P.vesselFill;
    ctx.beginPath();
    ctx.roundRect(drumX - drumW / 2, drumY - drumH / 2, drumW, drumH, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = P.muted;
    ctx.font = '9px monospace';
    ctx.fillText('D-101', drumX, drumY + 3);

    // 6. Reflux Pump P-101A
    const pumpX = drumX - 40,
      pumpY = drumY + 50;
    ctx.strokeStyle = P.accent;
    ctx.beginPath();
    ctx.moveTo(drumX, drumY + drumH / 2);
    ctx.lineTo(drumX, pumpY);
    ctx.lineTo(pumpX + 12, pumpY);
    ctx.stroke();

    // Centrifugal Pump Circle & Tangent Discharge Nozzle
    ctx.fillStyle = P.equipFill;
    ctx.beginPath();
    ctx.arc(pumpX, pumpY, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pumpX - 4, pumpY - 12);
    ctx.lineTo(pumpX + 4, pumpY - 12);
    ctx.lineTo(pumpX, pumpY);
    ctx.closePath();
    ctx.fillStyle = P.accent;
    ctx.fill();
    ctx.font = '9px monospace';
    ctx.fillText('P-101', pumpX, pumpY + 20);

    // Reflux Return Line back to Column
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(pumpX, pumpY - 12);
    ctx.lineTo(pumpX, colY + 85);
    ctx.lineTo(colX + colW, colY + 85);
    ctx.stroke();

    // Connection dot on column
    ctx.fillStyle = P.accent;
    ctx.beginPath();
    ctx.arc(colX + colW, colY + 85, 3.0, 0, Math.PI * 2);
    ctx.fill();

    // 7. Bottoms Thermosiphon Reboiler E-102
    const rebX = colX - 90,
      rebY = colY + colH - 25;
    ctx.fillStyle = P.equipFill;
    ctx.strokeStyle = P.reboilerStroke;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(rebX, rebY, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = P.text;
    ctx.font = '10px monospace';
    ctx.fillText('E-102', rebX, rebY + 3);

    // Bottom draw to reboiler
    ctx.beginPath();
    ctx.moveTo(colX + colR, colY + colH);
    ctx.lineTo(colX + colR, rebY + 20);
    ctx.lineTo(rebX, rebY + 20);
    ctx.lineTo(rebX, rebY + 22);
    ctx.stroke();

    // Reboiler vapor return to column
    ctx.beginPath();
    ctx.moveTo(rebX, rebY - 22);
    ctx.lineTo(rebX, colY + colH - 60);
    ctx.lineTo(colX, colY + colH - 60);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(colX, colY + colH - 60, 3.0, 0, Math.PI * 2);
    ctx.fill();

    // 8. Stream Data Callout Flags with Clean Leader Dots (Anatomy Standard)
    for (const stream of this.pidStreams) {
      const isHovered = this.hoveredEntity && this.hoveredEntity.data.id === stream.id;
      ctx.strokeStyle = isHovered ? P.accent : P.streamFlagStroke;
      ctx.lineWidth = 1.2;

      // Draw leader dot at stream location
      ctx.beginPath();
      ctx.arc(stream.x, stream.y, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = isHovered ? P.accent : P.streamDot;
      ctx.fill();

      // Flag Box
      ctx.fillStyle = isHovered ? P.streamFlagHoverBg : P.streamFlagBg;
      ctx.beginPath();
      ctx.roundRect(stream.x - 36, stream.y - 14, 72, 28, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isHovered ? P.accent : P.text;
      ctx.font = 'bold 10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(stream.id, stream.x, stream.y);
      ctx.font = '9px monospace';
      ctx.fillStyle = isHovered ? P.text : P.muted;
      ctx.fillText(stream.temp, stream.x, stream.y + 10);
    }
  }

  // =========================================================================
  // Experimental plant plots: no validated result is available.
  // =========================================================================

  renderUnavailableProcessPlot(title, reason) {
    const { ctx } = this;
    const { width, height } = this._logicalSize();
    const P = this._palette();
    ctx.fillStyle = P.plotBg;
    ctx.fillRect(0, 0, width, height);

    const padX = 56;
    const padY = 112;
    const plotW = Math.max(120, width - padX * 2);
    const plotH = Math.max(100, height - padY * 2);
    ctx.strokeStyle = P.plotAxis;
    ctx.lineWidth = 1;
    ctx.strokeRect(padX, padY, plotW, plotH);

    ctx.fillStyle = P.plotTitle;
    ctx.font = 'bold 14px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(title, width / 2, height / 2 - 12);
    ctx.fillStyle = P.plotSubtitle;
    ctx.font = '12px system-ui';
    ctx.fillText(reason, width / 2, height / 2 + 16);
  }

  renderVLEPhaseEnvelope() {
    this.renderUnavailableProcessPlot(
      'VLE phase envelope unavailable',
      'No independently reviewed phase-equilibrium reference is configured.'
    );
  }

  renderColumnTrayProfile() {
    this.renderUnavailableProcessPlot(
      'Distillation column profile unavailable',
      'No sourced crude assay, reviewed column model, or independent reference is configured.'
    );
  }

  // =========================================================================
  // Foreground HUD & Tooltips
  // =========================================================================

  renderHUD() {
    const { ctx } = this;
    const { width: canvasWidth } = this._logicalSize();
    const P = this._palette();

    // Top-Left Coordinates & Mode Banner (positioned at y=48 below centered #viewport-toolbar)
    const hudX = 14;
    const hudY = 48;
    const hudW = Math.min(320, Math.max(200, canvasWidth - 28));
    const hudH = 52;
    ctx.fillStyle = P.hudBg;
    ctx.strokeStyle = P.hudStroke;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(hudX, hudY, hudW, hudH, 6);
    else if (typeof ctx.rect === 'function') ctx.rect(hudX, hudY, hudW, hudH);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = P.accent;
    ctx.font = 'bold 11px system-ui';
    ctx.textAlign = 'left';

    const bannerTitles = {
      eda: 'Experimental Silicon Layout Example — No PDK',
      pcb: 'Synthetic PCB Layout Example — No Stackup',
      pid: 'Illustrative Process Diagram',
      vle: 'VLE Phase Envelope — Unavailable',
      tray_profile: 'Distillation Profile — Unavailable'
    };

    ctx.fillText(bannerTitles[this.mode] || 'Schematic Layout View', hudX + 10, hudY + 18);

    ctx.fillStyle = P.muted;
    ctx.font = '10px monospace';
    if (this.mode === 'eda') {
      ctx.fillText(
        `Cursor: X=${this.cursorCoords.canvasX} Y=${this.cursorCoords.canvasY} canvas units | no PDK scale`,
        hudX + 10,
        hudY + 36
      );
    } else if (this.mode === 'pcb') {
      ctx.fillText(
        `Cursor: X=${this.cursorCoords.canvasX} Y=${this.cursorCoords.canvasY} canvas units | no board scale`,
        hudX + 10,
        hudY + 36
      );
    } else {
      ctx.fillText(`Process Engineering Workspace | Zoom: ${(this.zoom * 100).toFixed(0)}%`, hudX + 10, hudY + 36);
    }

    // Interactive Hover / Selection Inspector Tooltip
    // Stacks cleanly below top-left HUD when canvasWidth < 680 to prevent HUD collision.
    const active = this.selectedEntity || this.hoveredEntity;
    if (active) {
      const cardW = Math.min(280, Math.max(200, canvasWidth - 28));
      const cardH = 95;
      const stackBelowHud = canvasWidth < 680;
      const cardX = stackBelowHud ? hudX : canvasWidth - cardW - 14;
      const cardY = stackBelowHud ? hudY + hudH + 10 : hudY;

      ctx.fillStyle = P.tooltipBg;
      ctx.strokeStyle = P.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(cardX, cardY, cardW, cardH, 6);
      else if (typeof ctx.rect === 'function') ctx.rect(cardX, cardY, cardW, cardH);
      ctx.fill();
      ctx.stroke();

      if (active.type === 'cell') {
        const c = active.data;
        ctx.fillStyle = P.accent;
        ctx.font = 'bold 12px monospace';
        ctx.fillText(`Cell: ${c.name} (${c.type})`, cardX + 12, cardY + 22);
        ctx.fillStyle = P.muted;
        ctx.font = '11px monospace';
        ctx.fillText(`Propagation Delay: ${c.delay ?? 'unavailable'}`, cardX + 12, cardY + 42);
        ctx.fillText(`Cell Area: ${c.area ?? 'unavailable'}`, cardX + 12, cardY + 60);
        ctx.fillText('PDK timing and area data: unavailable', cardX + 12, cardY + 78);
      } else if (active.type === 'pcb') {
        const p = active.data;
        ctx.fillStyle = P.tooltipPcb;
        ctx.font = 'bold 12px monospace';
        ctx.fillText(`Component: ${p.name}`, cardX + 12, cardY + 22);
        ctx.fillStyle = P.muted;
        ctx.font = '11px monospace';
        ctx.fillText(`Package: ${p.type}`, cardX + 12, cardY + 42);
        ctx.fillText(`Netlist: ${p.net}`, cardX + 12, cardY + 60);
        ctx.fillText(`Value: ${p.val}`, cardX + 12, cardY + 78);
      } else if (active.type === 'drc') {
        const d = active.data;
        ctx.fillStyle = P.drc;
        ctx.font = 'bold 12px monospace';
        ctx.fillText(`[Screening Finding] ${d.type}`, cardX + 12, cardY + 22);
        ctx.fillStyle = P.muted;
        ctx.font = '11px monospace';
        ctx.fillText(`Measured: ${d.measured}nm < Limit: ${d.rule}nm`, cardX + 12, cardY + 42);
        ctx.fillText(`Layer: ${d.layer ?? 'not configured'}`, cardX + 12, cardY + 60);
        ctx.fillText('No process-specific rule deck is configured', cardX + 12, cardY + 78);
      } else if (active.type === 'stream') {
        const s = active.data;
        ctx.fillStyle = P.accent;
        ctx.font = 'bold 12px monospace';
        ctx.fillText(`Stream: ${s.id} (${s.name})`, cardX + 12, cardY + 22);
        ctx.fillStyle = P.muted;
        ctx.font = '11px monospace';
        ctx.fillText(`Temperature: ${s.temp}`, cardX + 12, cardY + 42);
        ctx.fillText(`Operating Pressure: ${s.press}`, cardX + 12, cardY + 60);
        ctx.fillText(`Mass Flow Rate: ${s.flow}`, cardX + 12, cardY + 78);
      }
    }
  }
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SchematicLayoutUI };
}
if (typeof window !== 'undefined') {
  window.SchematicLayoutUI = SchematicLayoutUI;
}
