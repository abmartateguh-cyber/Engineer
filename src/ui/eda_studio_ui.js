/**
 * EDA Semiconductor Studio Panel (DOM-only, zero innerHTML).
 *
 * Orchestrates RTL Verilog logic synthesis, Liberty NLDM static timing
 * estimates, analytical standard-cell placement and multi-layer Manhattan
 * routing, caller-rule rectangle DRC screening with click-to-highlight,
 * MCMM STA + 3D PEX + Signal/Power Integrity (crosstalk / IR-drop),
 * binary GDSII stream export, and 3D Sky130 die stack push to Viewport3D.
 *
 * All metrics and artifacts carry experimental screening framing only; no
 * foundry signoff or tape-out readiness is implied.
 */
'use strict';

(function attachEdaStudioUI(globalScope) {
  const DEFAULT_CLOCK_PERIOD_NS = 5.0;
  const DEFAULT_FOUNDRY_NODE = 'sky130_fd_sc_hd';
  const STD_CELL_HEIGHT_UM = 4.0;
  const DEFAULT_DRC_RULES = Object.freeze({
    minWidth: 0.22,
    minSpacing: 0.14,
    minArea: 0.05
  });

  const CELL_WIDTH_BY_TYPE = Object.freeze({
    INV: 1.4,
    NAND2: 2.2,
    NOR2: 2.4,
    AND2: 2.6,
    OR2: 2.8,
    XOR2: 3.4,
    DFF: 4.8
  });

  const FOUNDRY_NODE_OPTIONS = Object.freeze([
    Object.freeze({ id: 'sky130_fd_sc_hd', label: 'sky130_fd_sc_hd (130nm High-Density)' }),
    Object.freeze({ id: 'sky130_fd_sc_hs', label: 'sky130_fd_sc_hs (130nm High-Speed)' }),
    Object.freeze({ id: 'sky130_fd_sc_ls', label: 'sky130_fd_sc_ls (130nm Low-Power)' })
  ]);

  const DEFAULT_MCMM_CORNERS = Object.freeze([
    Object.freeze({ name: 'SS_1.62V_125C', voltage: 1.62, temperatureC: 125, processScale: 1.18 }),
    Object.freeze({ name: 'TT_1.80V_25C', voltage: 1.8, temperatureC: 25, processScale: 1.0 }),
    Object.freeze({ name: 'FF_1.95V_-40C', voltage: 1.95, temperatureC: -40, processScale: 0.85 })
  ]);

  /**
   * Realistic sequential RTL presets compatible with LogicSynthesisEngine's
   * single-operator assignment and posedge flip-flop subset.
   * Note: port declarations intentionally avoid the substrings "reg" and
   * "wire" inside identifier names so regex port extraction remains exact.
   */
  const EDA_VERILOG_PRESETS = Object.freeze([
    Object.freeze({
      id: 'alu_4bit',
      label: 'alu_4bit — 4-bit Pipelined Ripple ALU Slice',
      description: 'Registered 4-bit add/logic ripple carry slice with input/output flops',
      source: [
        'module alu_4bit (',
        '  input clk, a0, a1, a2, a3, b0, b1, b2, b3, cin, op_sel,',
        '  output sum0, sum1, sum2, sum3, cout',
        ');',
        'reg qa0, qa1, qa2, qa3, qb0, qb1, qb2, qb3, qcin, qop;',
        'always @(posedge clk) qa0 <= a0;',
        'always @(posedge clk) qa1 <= a1;',
        'always @(posedge clk) qa2 <= a2;',
        'always @(posedge clk) qa3 <= a3;',
        'always @(posedge clk) qb0 <= b0;',
        'always @(posedge clk) qb1 <= b1;',
        'always @(posedge clk) qb2 <= b2;',
        'always @(posedge clk) qb3 <= b3;',
        'always @(posedge clk) qcin <= cin;',
        'always @(posedge clk) qop <= op_sel;',
        'wire p0, g0, cp0, c1, s0_w, op_n, m0;',
        'assign p0 = qa0 ^ qb0;',
        'assign g0 = qa0 & qb0;',
        'assign cp0 = p0 & qcin;',
        'assign c1 = g0 | cp0;',
        'assign s0_w = p0 ^ qcin;',
        'assign op_n = ~qop;',
        'assign m0 = s0_w & op_n;',
        'wire p1, g1, cp1, c2, s1_w, m1;',
        'assign p1 = qa1 ^ qb1;',
        'assign g1 = qa1 & qb1;',
        'assign cp1 = p1 & c1;',
        'assign c2 = g1 | cp1;',
        'assign s1_w = p1 ^ c1;',
        'assign m1 = s1_w | g1;',
        'wire p2, g2, cp2, c3, s2_w, m2;',
        'assign p2 = qa2 ^ qb2;',
        'assign g2 = qa2 & qb2;',
        'assign cp2 = p2 & c2;',
        'assign c3 = g2 | cp2;',
        'assign s2_w = p2 ^ c2;',
        'assign m2 = s2_w & qop;',
        'wire p3, g3, cp3, c4, s3_w, m3;',
        'assign p3 = qa3 ^ qb3;',
        'assign g3 = qa3 & qb3;',
        'assign cp3 = p3 & c3;',
        'assign c4 = g3 | cp3;',
        'assign s3_w = p3 ^ c3;',
        'assign m3 = s3_w ^ c3;',
        'always @(posedge clk) sum0 <= m0;',
        'always @(posedge clk) sum1 <= m1;',
        'always @(posedge clk) sum2 <= m2;',
        'always @(posedge clk) sum3 <= m3;',
        'always @(posedge clk) cout <= c4;',
        'endmodule'
      ].join('\n')
    }),
    Object.freeze({
      id: 'uart_tx_8n1',
      label: 'uart_tx_8n1 — 8N1 UART TX Parity & Serializer',
      description: 'Registered UART byte latch, even-parity XOR tree, and TX line driver',
      source: [
        'module uart_tx_8n1 (',
        '  input clk, tx_start, rst_n, d0, d1, d2, d3, d4, d5, d6, d7,',
        '  output tx_line, tx_busy, parity_bit',
        ');',
        'reg qs0, qs1, qs2, qs3, qs4, qs5, qs6, qs7, q_go, q_rst;',
        'always @(posedge clk) qs0 <= d0;',
        'always @(posedge clk) qs1 <= d1;',
        'always @(posedge clk) qs2 <= d2;',
        'always @(posedge clk) qs3 <= d3;',
        'always @(posedge clk) qs4 <= d4;',
        'always @(posedge clk) qs5 <= d5;',
        'always @(posedge clk) qs6 <= d6;',
        'always @(posedge clk) qs7 <= d7;',
        'always @(posedge clk) q_go <= tx_start;',
        'always @(posedge clk) q_rst <= rst_n;',
        'wire x01, x23, x45, x67, x03, x47, par_w, start_n, shift_gate, tx_d, busy_d;',
        'assign x01 = qs0 ^ qs1;',
        'assign x23 = qs2 ^ qs3;',
        'assign x45 = qs4 ^ qs5;',
        'assign x67 = qs6 ^ qs7;',
        'assign x03 = x01 ^ x23;',
        'assign x47 = x45 ^ x67;',
        'assign par_w = x03 ^ x47;',
        'assign start_n = ~q_go;',
        'assign shift_gate = qs0 & q_go;',
        'assign tx_d = shift_gate | start_n;',
        'assign busy_d = q_go & q_rst;',
        'always @(posedge clk) parity_bit <= par_w;',
        'always @(posedge clk) tx_line <= tx_d;',
        'always @(posedge clk) tx_busy <= busy_d;',
        'endmodule'
      ].join('\n')
    }),
    Object.freeze({
      id: 'spi_master_ctrl',
      label: 'spi_master_ctrl — SPI Mode-0 Master Shift Controller',
      description: '4-stage MOSI shift pipeline, SCLK divider toggle, CS_N & MISO sampler',
      source: [
        'module spi_master_ctrl (',
        '  input clk, cs_req, div_in, mosi_d0, mosi_d1, mosi_d2, mosi_d3, miso_in,',
        '  output sclk_out, cs_n_out, mosi_out, miso_q, done_flag',
        ');',
        'reg q_req, q_div, sr0, sr1, sr2, sr3, q_miso;',
        'always @(posedge clk) q_req <= cs_req;',
        'always @(posedge clk) q_div <= div_in;',
        'always @(posedge clk) sr0 <= mosi_d0;',
        'always @(posedge clk) sr1 <= sr0;',
        'always @(posedge clk) sr2 <= sr1;',
        'always @(posedge clk) sr3 <= sr2;',
        'always @(posedge clk) q_miso <= miso_in;',
        'wire div_n, sclk_d, cs_n_d, mosi_gate, mosi_d, done_n, done_d, miso_d;',
        'assign div_n = ~q_div;',
        'assign sclk_d = div_n & q_req;',
        'assign cs_n_d = ~q_req;',
        'assign mosi_gate = sr3 & q_req;',
        'assign mosi_d = mosi_gate | mosi_d3;',
        'assign done_n = ~sr2;',
        'assign done_d = sr3 & done_n;',
        'assign miso_d = q_miso & q_req;',
        'always @(posedge clk) sclk_out <= sclk_d;',
        'always @(posedge clk) cs_n_out <= cs_n_d;',
        'always @(posedge clk) mosi_out <= mosi_d;',
        'always @(posedge clk) miso_q <= miso_d;',
        'always @(posedge clk) done_flag <= done_d;',
        'endmodule'
      ].join('\n')
    }),
    Object.freeze({
      id: 'riscv_regfile',
      label: 'riscv_regfile — RISC-V Dual-Read Bypass & Flag Slice',
      description: 'Dual operand register slice with forwarding enable, equality compare, and hazard flag',
      source: [
        'module riscv_regfile (',
        '  input clk, wr_en, rd_sel, rs1_a, rs1_b, rs2_a, rs2_b, fwd_en,',
        '  output alu_qa, alu_qb, fwd_hit, eq_flag',
        ');',
        'reg qa0, qa1, qb0, qb1, q_we, q_sel, q_fwd;',
        'always @(posedge clk) qa0 <= rs1_a;',
        'always @(posedge clk) qa1 <= rs1_b;',
        'always @(posedge clk) qb0 <= rs2_a;',
        'always @(posedge clk) qb1 <= rs2_b;',
        'always @(posedge clk) q_we <= wr_en;',
        'always @(posedge clk) q_sel <= rd_sel;',
        'always @(posedge clk) q_fwd <= fwd_en;',
        'wire sel_a, sel_b, bypass_a, bypass_b, diff0, diff1, cmp_or, eq_d, fwd_d;',
        'assign sel_a = qa0 & q_sel;',
        'assign sel_b = qb0 & q_sel;',
        'assign bypass_a = sel_a | qa1;',
        'assign bypass_b = sel_b | qb1;',
        'assign diff0 = qa0 ^ qb0;',
        'assign diff1 = qa1 ^ qb1;',
        'assign cmp_or = diff0 | diff1;',
        'assign eq_d = ~cmp_or;',
        'assign fwd_d = q_we & q_fwd;',
        'always @(posedge clk) alu_qa <= bypass_a;',
        'always @(posedge clk) alu_qb <= bypass_b;',
        'always @(posedge clk) fwd_hit <= fwd_d;',
        'always @(posedge clk) eq_flag <= eq_d;',
        'endmodule'
      ].join('\n')
    })
  ]);

  const PRESET_BY_ID = Object.freeze(
    EDA_VERILOG_PRESETS.reduce((map, preset) => {
      map[preset.id] = preset;
      return map;
    }, Object.create(null))
  );

  function safeRequire(modulePath) {
    if (typeof require !== 'function') return null;
    try {
      return require(modulePath);
    } catch (_) {
      return null;
    }
  }

  function positiveOrDefault(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : fallback;
  }

  function setAttr(el, name, value) {
    if (el && typeof el.setAttribute === 'function') {
      el.setAttribute(name, String(value));
    }
  }

  function replaceDomChildren(container, nodes) {
    if (!container) return;
    if (typeof container.replaceChildren === 'function') {
      container.replaceChildren(...nodes);
      return;
    }
    if (Array.isArray(container.children)) {
      container.children.length = 0;
    }
    if (typeof container.appendChild === 'function') {
      for (const node of nodes) {
        container.appendChild(node);
      }
    }
  }

  function sanitizeGdsName(raw, maxLen, fallback) {
    const cleaned = String(raw || '')
      .replace(/[^\x20-\x7e]/g, '_')
      .trim()
      .slice(0, maxLen);
    return cleaned.length > 0 ? cleaned : fallback;
  }

  function formatFixed(value, decimals = 2) {
    if (!Number.isFinite(value)) return 'Unavailable';
    const factor = 10 ** decimals;
    return String(Math.round(value * factor) / factor);
  }

  function decodeBase64ToBytes(base64Str) {
    if (typeof base64Str !== 'string' || base64Str.length === 0) return null;
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(base64Str, 'base64'));
    }
    if (typeof atob === 'function') {
      const bin = atob(base64Str);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    }
    return null;
  }

  function readUint16BE(bytes, offset) {
    if (!bytes || offset + 2 > bytes.length) return null;
    return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
  }

  function readInt16BE(bytes, offset) {
    const u = readUint16BE(bytes, offset);
    if (u === null) return null;
    return u >= 0x8000 ? u - 0x10000 : u;
  }

  function buildProceduralDieGeometry(layout, THREE) {
    const coreWidth = positiveOrDefault(layout?.coreWidth, 60);
    const coreHeight = positiveOrDefault(layout?.coreHeight, 24);
    const zBands = [
      { key: 'P-Substrate', z0: -2.0, z1: 0.0, rects: [{ x: 0, y: 0, w: coreWidth, h: coreHeight }] },
      {
        key: 'StandardCells',
        z0: 0.0,
        z1: 0.9,
        rects: Object.values(layout?.placements || {}).map((p) => ({ x: p.x, y: p.y, w: p.width, h: p.height }))
      }
    ];
    const m1Rects = [];
    const m2Rects = [];
    for (const net of layout?.routes || []) {
      for (const seg of net?.segments || []) {
        const horiz = Math.abs(seg.x2 - seg.x1) >= Math.abs(seg.y2 - seg.y1);
        const rect = {
          x: Math.min(seg.x1, seg.x2) - (horiz ? 0 : 0.25),
          y: Math.min(seg.y1, seg.y2) - (horiz ? 0.25 : 0),
          w: Math.max(0.5, Math.abs(seg.x2 - seg.x1)),
          h: Math.max(0.5, Math.abs(seg.y2 - seg.y1))
        };
        if (seg.layer === 'M2' || seg.layer === 'Metal2') m2Rects.push(rect);
        else m1Rects.push(rect);
      }
    }
    if (m1Rects.length > 0) zBands.push({ key: 'Metal1', z0: 1.37, z1: 1.73, rects: m1Rects });
    if (m2Rects.length > 0) zBands.push({ key: 'Metal2', z0: 2.0, z1: 2.36, rects: m2Rects });

    const totalBoxes = zBands.reduce((acc, band) => acc + band.rects.length, 0);
    const positions = new Float32Array(totalBoxes * 24 * 3);
    const normals = new Float32Array(totalBoxes * 24 * 3);
    const indices = new Uint32Array(totalBoxes * 36);
    let vOff = 0;
    let iOff = 0;
    const faceTemplates = [
      {
        n: [0, 0, -1],
        c: (x0, y0, z0, x1, y1) => [
          [x0, y0, z0],
          [x0, y1, z0],
          [x1, y1, z0],
          [x1, y0, z0]
        ]
      },
      {
        n: [0, 0, 1],
        c: (x0, y0, z0, x1, y1, z1) => [
          [x0, y0, z1],
          [x1, y0, z1],
          [x1, y1, z1],
          [x0, y1, z1]
        ]
      },
      {
        n: [0, -1, 0],
        c: (x0, y0, z0, x1, y1, z1) => [
          [x0, y0, z0],
          [x1, y0, z0],
          [x1, y0, z1],
          [x0, y0, z1]
        ]
      },
      {
        n: [0, 1, 0],
        c: (x0, y0, z0, x1, y1, z1) => [
          [x1, y1, z0],
          [x0, y1, z0],
          [x0, y1, z1],
          [x1, y1, z1]
        ]
      },
      {
        n: [-1, 0, 0],
        c: (x0, y0, z0, x1, y1, z1) => [
          [x0, y1, z0],
          [x0, y0, z0],
          [x0, y0, z1],
          [x0, y1, z1]
        ]
      },
      {
        n: [1, 0, 0],
        c: (x0, y0, z0, x1, y1, z1) => [
          [x1, y0, z0],
          [x1, y1, z0],
          [x1, y1, z1],
          [x1, y0, z1]
        ]
      }
    ];

    for (const band of zBands) {
      for (const r of band.rects) {
        const x0 = r.x;
        const y0 = r.y;
        const x1 = r.x + Math.max(0.05, r.w);
        const y1 = r.y + Math.max(0.05, r.h);
        for (const face of faceTemplates) {
          const baseV = vOff;
          const pts = face.c(x0, y0, band.z0, x1, y1, band.z1);
          for (const pt of pts) {
            positions[vOff * 3] = pt[0];
            positions[vOff * 3 + 1] = pt[1];
            positions[vOff * 3 + 2] = pt[2];
            normals[vOff * 3] = face.n[0];
            normals[vOff * 3 + 1] = face.n[1];
            normals[vOff * 3 + 2] = face.n[2];
            vOff++;
          }
          indices[iOff++] = baseV;
          indices[iOff++] = baseV + 1;
          indices[iOff++] = baseV + 2;
          indices[iOff++] = baseV;
          indices[iOff++] = baseV + 2;
          indices[iOff++] = baseV + 3;
        }
      }
    }

    if (THREE && typeof THREE.BufferGeometry === 'function' && typeof THREE.BufferAttribute === 'function') {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geom.setIndex(new THREE.BufferAttribute(indices, 1));
      if (typeof geom.computeBoundingBox === 'function') geom.computeBoundingBox();
      if (typeof geom.computeBoundingSphere === 'function') geom.computeBoundingSphere();
      geom.userData = {
        assemblyType: 'sky130-cmos-silicon-die-procedural',
        isEngineeringPart: true,
        partNumber: 'SKY130-CMOS-DIE-STACK',
        coreWidthUm: coreWidth,
        coreHeightUm: coreHeight
      };
      return { geometry: geom, vertexCount: vOff, triangleCount: iOff / 3, layerCount: zBands.length };
    }

    const mkVecAttr = (arr, itemSize) => ({
      array: arr,
      itemSize,
      count: arr.length / itemSize,
      getX: (i) => arr[i * itemSize],
      getY: (i) => arr[i * itemSize + 1],
      getZ: (i) => arr[i * itemSize + 2]
    });
    return {
      geometry: {
        attributes: {
          position: mkVecAttr(positions, 3),
          normal: mkVecAttr(normals, 3)
        },
        index: {
          array: indices,
          count: indices.length,
          getX: (i) => indices[i]
        },
        userData: {
          assemblyType: 'sky130-cmos-silicon-die-procedural',
          isEngineeringPart: true,
          partNumber: 'SKY130-CMOS-DIE-STACK',
          coreWidthUm: coreWidth,
          coreHeightUm: coreHeight
        }
      },
      vertexCount: vOff,
      triangleCount: iOff / 3,
      layerCount: zBands.length
    };
  }

  class EDAStudioUI {
    constructor(options = {}) {
      let opts = {};
      if (typeof options === 'string') {
        const docRef = typeof document !== 'undefined' ? document : null;
        opts = { container: docRef?.getElementById ? docRef.getElementById(options) : null };
      } else if (options && typeof options.appendChild === 'function') {
        opts = { container: options };
      } else if (options && typeof options === 'object') {
        opts = options;
      }

      this.doc = opts.document || opts.container?.ownerDocument || (typeof document !== 'undefined' ? document : null);
      this.container = opts.container || null;
      this.api =
        opts.api ||
        (typeof window !== 'undefined' &&
          (window.omniEngAPI ||
            (window.electronAPI && window.electronAPI.domains && window.electronAPI.domains.eda) ||
            (window.omnieng && window.omnieng.domains && window.omnieng.domains.eda))) ||
        null;

      const localResultView =
        (typeof window !== 'undefined' && window.OmniEdaResultView) || safeRequire('./eda_result_view');
      this.resultView = opts.resultView || localResultView || null;

      this.viewport =
        opts.viewport ||
        (typeof window !== 'undefined' && (window.viewport3d || window.viewport || window.Viewport3DInstance)) ||
        null;

      this.onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : null;
      this.onResult = typeof opts.onResult === 'function' ? opts.onResult : null;

      // Empty boot: no preset/source is loaded unless the caller explicitly
      // passes a valid preset id or a non-blank verilogSource. Templates stay
      // available through the preset dropdown on user action.
      const initialPreset = PRESET_BY_ID[opts.preset] ? opts.preset : '';
      this.selectedPreset = initialPreset;
      this._verilogSource =
        typeof opts.verilogSource === 'string' && opts.verilogSource.trim().length > 0
          ? opts.verilogSource
          : initialPreset
            ? PRESET_BY_ID[initialPreset].source
            : '';
      this.clockPeriodNs = positiveOrDefault(opts.clockPeriodNs, DEFAULT_CLOCK_PERIOD_NS);
      this.foundryNode =
        typeof opts.foundryNode === 'string' && opts.foundryNode ? opts.foundryNode : DEFAULT_FOUNDRY_NODE;
      // Explicit signoff clock skew (ns) requested via overrides; null keeps the
      // engine-side default. Persisted so a later period retarget re-applies it.
      this.signoffSkewNs = Number.isFinite(opts.clockSkewNs) && opts.clockSkewNs >= 0 ? opts.clockSkewNs : null;
      this.drcRules =
        opts.drcRules && typeof opts.drcRules === 'object'
          ? {
              minWidth: Number.isFinite(opts.drcRules.minWidth) ? opts.drcRules.minWidth : DEFAULT_DRC_RULES.minWidth,
              minSpacing: Number.isFinite(opts.drcRules.minSpacing)
                ? opts.drcRules.minSpacing
                : DEFAULT_DRC_RULES.minSpacing,
              minArea: Number.isFinite(opts.drcRules.minArea) ? opts.drcRules.minArea : DEFAULT_DRC_RULES.minArea
            }
          : { ...DEFAULT_DRC_RULES };

      this.SiliconLayoutGeneratorCtor = opts.SiliconLayoutGenerator || null;
      this.threeNamespace = opts.THREE || null;

      this.mounted = false;
      this._elements = null;
      this._cleanups = [];
      this._slotCleanups = { layout: [], drc: [] };
      this._designEpoch = 0;

      this.lastSynthesis = null;
      this.lastSignoff = null;
      this.lastLayout = null;
      this.lastCanvas = null;
      this.lastDrc = null;
      this.lastMcmm = null;
      this.lastPex = null;
      this.lastSignalIntegrity = null;
      this.lastPowerIntegrity = null;
      this.lastGdsii = null;
      this.last3D = null;
      this.lastStatus = 'Ready';

      if (this.container && opts.autoMount !== false) {
        this.mount(this.container);
      }
    }

    _resolveDoc() {
      if (this.doc && typeof this.doc.createElement === 'function') return this.doc;
      if (this.container?.ownerDocument && typeof this.container.ownerDocument.createElement === 'function') {
        this.doc = this.container.ownerDocument;
        return this.doc;
      }
      if (typeof document !== 'undefined' && document && typeof document.createElement === 'function') {
        this.doc = document;
        return this.doc;
      }
      return null;
    }

    _trackListener(el, type, handler) {
      if (!el || typeof el.addEventListener !== 'function') return;
      el.addEventListener(type, handler);
      this._cleanups.push(() => {
        if (typeof el.removeEventListener === 'function') {
          el.removeEventListener(type, handler);
        }
      });
    }

    _trackSlotListener(slotKey, el, type, handler) {
      if (!el || typeof el.addEventListener !== 'function') return;
      if (!this._slotCleanups[slotKey]) {
        this._slotCleanups[slotKey] = [];
      }
      el.addEventListener(type, handler);
      this._slotCleanups[slotKey].push(() => {
        if (typeof el.removeEventListener === 'function') {
          el.removeEventListener(type, handler);
        }
      });
    }

    _cleanupSlotListeners(slotKey) {
      if (slotKey === 'layout' && this.lastCanvas && typeof this.lastCanvas._cleanupThemeListener === 'function') {
        try {
          this.lastCanvas._cleanupThemeListener();
        } catch (_) {}
      }
      const list = this._slotCleanups?.[slotKey];
      if (!Array.isArray(list)) return;
      while (list.length > 0) {
        const fn = list.pop();
        try {
          fn();
        } catch (_) {
          // Ignore cleanup errors during slot replacement.
        }
      }
    }

    _resetSlotDom(slotEl, message = 'Not yet executed.') {
      if (!slotEl) return;
      const children = Array.from(slotEl.children || []);
      for (const child of children) {
        if (typeof child?._cleanupThemeListener === 'function') {
          try {
            child._cleanupThemeListener();
          } catch (_) {}
        }
      }
      if (typeof slotEl.replaceChildren === 'function') {
        slotEl.replaceChildren();
      }
      slotEl.textContent = message;
    }

    _invalidateDownstream({ clearSynthesis = false } = {}) {
      if (clearSynthesis) {
        this._designEpoch = (this._designEpoch || 0) + 1;
        this.lastSynthesis = null;
        this.lastSignoff = null;
        this._resetSlotDom(this._elements?.synthesisSlot);
      }
      this._cleanupSlotListeners('layout');
      this._cleanupSlotListeners('drc');
      this.lastLayout = null;
      this.lastCanvas = null;
      this.lastDrc = null;
      this.lastMcmm = null;
      this.lastPex = null;
      this.lastSignalIntegrity = null;
      this.lastPowerIntegrity = null;
      this.lastGdsii = null;
      this.last3D = null;
      this._resetSlotDom(this._elements?.layoutSlot);
      this._resetSlotDom(this._elements?.drcSlot);
      this._resetSlotDom(this._elements?.signoffSlot);
      this._resetSlotDom(this._elements?.gdsSlot);
      this._resetSlotDom(this._elements?.viewportSlot);
    }

    _detachListeners() {
      this._cleanupSlotListeners('layout');
      this._cleanupSlotListeners('drc');
      while (this._cleanups.length > 0) {
        const fn = this._cleanups.pop();
        try {
          fn();
        } catch (_) {
          // Ignore cleanup errors during teardown.
        }
      }
    }

    _setStatus(message, level = 'info') {
      this.lastStatus = String(message || '');
      const statusEl = this._elements?.statusBar;
      if (statusEl) {
        statusEl.textContent = this.lastStatus;
        statusEl.className = `eda-status-bar status-indicator status-${level}`;
      }
      if (this.onStatus) {
        try {
          this.onStatus({ message: this.lastStatus, level });
        } catch (_) {
          // Keep panel resilient if caller status callback throws.
        }
      }
    }

    _emitResult(stage, payload) {
      if (this.onResult) {
        try {
          this.onResult({ stage, payload });
        } catch (_) {
          // Keep panel resilient if caller result callback throws.
        }
      }
    }

    _resolveApiMethod(names) {
      if (!this.api || typeof this.api !== 'object') return null;
      for (const name of names) {
        if (typeof this.api[name] === 'function') {
          return this.api[name].bind(this.api);
        }
      }
      return null;
    }

    _resolveSiliconLayoutGenerator() {
      if (typeof this.SiliconLayoutGeneratorCtor === 'function') return this.SiliconLayoutGeneratorCtor;
      if (typeof window !== 'undefined' && typeof window.SiliconLayoutGenerator === 'function') {
        return window.SiliconLayoutGenerator;
      }
      const mod = safeRequire('../core/cad/silicon_layout_generator');
      return mod && typeof mod.SiliconLayoutGenerator === 'function' ? mod.SiliconLayoutGenerator : null;
    }

    _resolveThree() {
      if (this.threeNamespace) return this.threeNamespace;
      if (typeof window !== 'undefined' && window.THREE) return window.THREE;
      return safeRequire('three');
    }

    _createSection(doc, headingText, slotClassName) {
      const section = doc.createElement('section');
      section.className = 'eda-studio-section';
      const title = doc.createElement('div');
      title.className = 'eda-section-title';
      title.textContent = headingText;
      const slot = doc.createElement('div');
      slot.className = slotClassName;
      slot.textContent = 'Not yet executed.';
      section.appendChild(title);
      section.appendChild(slot);
      return { section, slot };
    }

    _createButton(doc, label, className, handler) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${className}`;
      btn.textContent = label;
      setAttr(btn, 'type', 'button');
      this._trackListener(btn, 'click', () => {
        let resultPromise;
        try {
          resultPromise = Promise.resolve(handler());
        } catch (err) {
          resultPromise = Promise.reject(err);
        }
        resultPromise.catch((err) => {
          this._setStatus(`Operation failed: ${err?.message || String(err)}`, 'error');
        });
      });
      return btn;
    }

    mount(containerEl) {
      if (!containerEl || typeof containerEl.appendChild !== 'function') {
        return { success: false, error: 'A mountable container element is required.' };
      }
      this.container = containerEl;
      const doc = this._resolveDoc();
      if (!doc) {
        return { success: false, error: 'Document createElement implementation is unavailable.' };
      }

      this._detachListeners();

      const root = doc.createElement('div');
      root.className = 'eda-studio-panel eda-studio-root';
      setAttr(root, 'data-panel', 'eda-studio');

      // Header
      const header = doc.createElement('div');
      header.className = 'eda-studio-header';
      const heading = doc.createElement('div');
      heading.className = 'eda-studio-title';
      heading.textContent = 'EDA Semiconductor Studio (RTL -> P&R -> STA/DRC -> GDSII -> 3D Die)';
      const disclaimer = doc.createElement('span');
      disclaimer.className = 'eda-studio-disclaimer';
      disclaimer.textContent = 'Experimental analytical estimates — not foundry signoff';
      header.appendChild(heading);
      header.appendChild(disclaimer);

      // Controls grid (responsive via .eda-studio-controls / .eda-controls-grid CSS)
      const controls = doc.createElement('div');
      controls.className = 'eda-studio-controls eda-controls-grid';

      const presetWrap = doc.createElement('label');
      presetWrap.className = 'eda-control-label';
      presetWrap.textContent = 'Design Preset';
      const presetSelect = doc.createElement('select');
      presetSelect.className = 'eda-preset-select prop-input-select';
      setAttr(presetSelect, 'aria-label', 'Verilog design preset');
      const blankOpt = doc.createElement('option');
      blankOpt.value = '';
      blankOpt.textContent = 'Load RTL Template…';
      setAttr(blankOpt, 'value', '');
      presetSelect.appendChild(blankOpt);
      for (const preset of EDA_VERILOG_PRESETS) {
        const opt = doc.createElement('option');
        opt.value = preset.id;
        opt.textContent = preset.label;
        setAttr(opt, 'value', preset.id);
        presetSelect.appendChild(opt);
      }
      presetSelect.value = this.selectedPreset;
      presetWrap.appendChild(presetSelect);

      const clockWrap = doc.createElement('label');
      clockWrap.className = 'eda-control-label';
      clockWrap.textContent = 'Target Clock Period (ns)';
      const clockInput = doc.createElement('input');
      clockInput.className = 'eda-clock-input prop-input';
      clockInput.type = 'number';
      clockInput.value = String(this.clockPeriodNs);
      setAttr(clockInput, 'type', 'number');
      setAttr(clockInput, 'min', '0.1');
      setAttr(clockInput, 'step', '0.1');
      setAttr(clockInput, 'aria-label', 'Target clock period in nanoseconds');
      clockWrap.appendChild(clockInput);

      const nodeWrap = doc.createElement('label');
      nodeWrap.className = 'eda-control-label';
      nodeWrap.textContent = 'Foundry Standard-Cell Node';
      const nodeSelect = doc.createElement('select');
      nodeSelect.className = 'eda-node-select prop-input-select';
      setAttr(nodeSelect, 'aria-label', 'Foundry standard-cell node');
      for (const nodeSpec of FOUNDRY_NODE_OPTIONS) {
        const opt = doc.createElement('option');
        opt.value = nodeSpec.id;
        opt.textContent = nodeSpec.label;
        setAttr(opt, 'value', nodeSpec.id);
        nodeSelect.appendChild(opt);
      }
      nodeSelect.value = this.foundryNode;
      nodeWrap.appendChild(nodeSelect);

      controls.appendChild(presetWrap);
      controls.appendChild(clockWrap);
      controls.appendChild(nodeWrap);

      // Verilog source editor
      const rtlLabel = doc.createElement('label');
      rtlLabel.className = 'eda-rtl-label eda-control-label';
      rtlLabel.textContent = 'RTL Verilog Source';
      const rtlEditor = doc.createElement('textarea');
      rtlEditor.className = 'eda-verilog-editor eda-rtl-textarea code-editor-textarea';
      rtlEditor.rows = 11;
      rtlEditor.value = this._verilogSource;
      rtlEditor.placeholder = 'Enter Verilog RTL source, or load a template from the preset dropdown.';
      setAttr(rtlEditor, 'placeholder', 'Enter Verilog RTL source, or load a template from the preset dropdown.');
      setAttr(rtlEditor, 'rows', '11');
      setAttr(rtlEditor, 'spellcheck', 'false');
      setAttr(rtlEditor, 'aria-label', 'RTL Verilog source editor');
      rtlLabel.appendChild(rtlEditor);

      // Listeners for inputs
      this._trackListener(presetSelect, 'change', () => {
        const nextId = presetSelect.value;
        if (PRESET_BY_ID[nextId]) {
          this.selectedPreset = nextId;
          this.setVerilogSource(PRESET_BY_ID[nextId].source);
          // Keep the top inspector textarea in sync so either Synth button uses this source.
          try {
            const topEditor = doc.getElementById('txt-verilog');
            if (topEditor && topEditor.value !== PRESET_BY_ID[nextId].source) {
              topEditor.value = PRESET_BY_ID[nextId].source;
              topEditor.dispatchEvent(new Event('input', { bubbles: true }));
            }
          } catch (_) {}
          this._setStatus(`Loaded preset ${nextId}: ${PRESET_BY_ID[nextId].description}`, 'info');
        } else if (nextId === '') {
          this.selectedPreset = '';
          this.setVerilogSource('');
          this._setStatus('No RTL template loaded — enter Verilog source or choose a preset template.', 'info');
        }
      });
      this._trackListener(rtlEditor, 'input', () => {
        const nextVal = String(rtlEditor.value || '');
        if (nextVal !== this._verilogSource) {
          this._verilogSource = nextVal;
          this._invalidateDownstream({ clearSynthesis: true });
          // Mirror typing into the top inspector textarea so its Synth button stays current.
          try {
            const topEditor = doc.getElementById('txt-verilog');
            if (topEditor && topEditor.value !== nextVal) topEditor.value = nextVal;
          } catch (_) {}
        }
      });
      this._trackListener(clockInput, 'change', () => {
        const nextPeriod = positiveOrDefault(clockInput.value, DEFAULT_CLOCK_PERIOD_NS);
        if (nextPeriod !== this.clockPeriodNs) {
          this.clockPeriodNs = nextPeriod;
          this.lastMcmm = null;
          this.lastPex = null;
          this.lastSignalIntegrity = null;
          this.lastPowerIntegrity = null;
          this._resetSlotDom(this._elements?.signoffSlot);
          if (this.lastSynthesis && this.resultView?.resolveSignoff) {
            const signoffOptions = {
              clockPeriodNs: nextPeriod,
              ...(Number.isFinite(this.signoffSkewNs) ? { clockSkewNs: this.signoffSkewNs } : {})
            };
            const resolved = this.resultView.resolveSignoff(this.lastSynthesis, signoffOptions);
            if (resolved?.signoff) this.lastSignoff = resolved.signoff;
            const doc = this._resolveDoc();
            if (doc && this._elements?.synthesisSlot && this.resultView?.renderVerilogResult) {
              this.resultView.renderVerilogResult(this.lastSynthesis, doc, this._elements.synthesisSlot, {
                clockPeriodNs: nextPeriod,
                foundryNode: this.foundryNode,
                ...(Number.isFinite(this.signoffSkewNs) ? { clockSkewNs: this.signoffSkewNs } : {})
              });
            }
          }
        }
        clockInput.value = String(this.clockPeriodNs);
      });
      this._trackListener(nodeSelect, 'change', () => {
        const nextNode = String(nodeSelect.value || DEFAULT_FOUNDRY_NODE);
        if (nextNode !== this.foundryNode) {
          this.foundryNode = nextNode;
          this._invalidateDownstream({ clearSynthesis: true });
        }
      });

      // Action toolbar
      const toolbar = doc.createElement('div');
      toolbar.className = 'eda-studio-toolbar eda-action-bar';

      const btnSynth = this._createButton(doc, 'Synthesize & NLDM STA', 'btn-primary eda-btn-synth', () =>
        this.runSynthesis()
      );
      const btnPnr = this._createButton(doc, 'Place & Route (8-Layer)', 'btn-secondary eda-btn-pnr', () =>
        this.runPlaceAndRoute()
      );
      const btnDrc = this._createButton(doc, 'Run DRC Signoff', 'btn-secondary eda-btn-drc', () => this.runDrc());
      const btnMcmm = this._createButton(doc, 'MCMM STA + SI/IR', 'btn-secondary eda-btn-mcmm', () =>
        this.runMcmmAndSi()
      );
      const btnGds = this._createButton(doc, 'Export GDSII (.gds)', 'btn-secondary eda-btn-gds', () =>
        this.exportGdsii()
      );
      const btn3D = this._createButton(doc, 'Push 3D Die Stack', 'btn-secondary eda-btn-3d', () =>
        this.push3DToViewport()
      );
      toolbar.appendChild(btnSynth);
      toolbar.appendChild(btnPnr);
      toolbar.appendChild(btnDrc);
      toolbar.appendChild(btnMcmm);
      toolbar.appendChild(btnGds);
      toolbar.appendChild(btn3D);

      // Status bar
      const statusBar = doc.createElement('div');
      statusBar.className = 'eda-status-bar status-indicator status-info';
      setAttr(statusBar, 'role', 'status');
      statusBar.textContent =
        'Ready — load an RTL template or enter Verilog source, then execute synthesis -> P&R -> signoff -> GDSII/3D.';

      // Output sections
      const synthSec = this._createSection(doc, '1. RTL Synthesis & Liberty NLDM Timing', 'eda-synthesis-output');
      const layoutSec = this._createSection(doc, '2. Interactive 8-Layer Die Layout (P&R)', 'eda-layout-output');
      const drcSec = this._createSection(doc, '3. Design Rule Screen & Click-Highlight', 'eda-drc-output');
      const mcmmSec = this._createSection(
        doc,
        '4. MCMM Multi-Corner STA + 3D PEX + SI / IR-Drop',
        'eda-mcmm-si-output'
      );
      const gdsSec = this._createSection(doc, '5. Binary GDSII Stream Export', 'eda-gds-output');
      const vpSec = this._createSection(doc, '6. 3D Sky130 Silicon Die Stack', 'eda-viewport3d-status');

      root.appendChild(header);
      root.appendChild(controls);
      root.appendChild(rtlLabel);
      root.appendChild(toolbar);
      root.appendChild(statusBar);
      root.appendChild(synthSec.section);
      root.appendChild(layoutSec.section);
      root.appendChild(drcSec.section);
      root.appendChild(mcmmSec.section);
      root.appendChild(gdsSec.section);
      root.appendChild(vpSec.section);

      replaceDomChildren(this.container, [root]);

      this._elements = {
        root,
        presetSelect,
        clockInput,
        nodeSelect,
        rtlEditor,
        toolbar,
        buttons: { btnSynth, btnPnr, btnDrc, btnMcmm, btnGds, btn3D },
        statusBar,
        synthesisSlot: synthSec.slot,
        layoutSlot: layoutSec.slot,
        drcSlot: drcSec.slot,
        signoffSlot: mcmmSec.slot,
        gdsSlot: gdsSec.slot,
        viewportSlot: vpSec.slot
      };
      this.mounted = true;
      return { success: true, root };
    }

    getSelectedPreset() {
      if (this._elements?.presetSelect && typeof this._elements.presetSelect.value === 'string') {
        this.selectedPreset = String(this._elements.presetSelect.value);
      }
      return this.selectedPreset;
    }

    setVerilogSource(src) {
      const nextSource = typeof src === 'string' ? src : String(src || '');
      if (nextSource !== this._verilogSource) {
        this._invalidateDownstream({ clearSynthesis: true });
      }
      this._verilogSource = nextSource;
      if (this._elements?.rtlEditor) {
        this._elements.rtlEditor.value = this._verilogSource;
      }
      return this._verilogSource;
    }

    _syncInputs() {
      if (this._elements?.rtlEditor && typeof this._elements.rtlEditor.value === 'string') {
        if (this._elements.rtlEditor.value !== this._verilogSource) {
          this._invalidateDownstream({ clearSynthesis: true });
        }
        this._verilogSource = this._elements.rtlEditor.value;
      }
      if (this._elements?.clockInput) {
        this.clockPeriodNs = positiveOrDefault(this._elements.clockInput.value, this.clockPeriodNs);
      }
      if (this._elements?.nodeSelect && this._elements.nodeSelect.value) {
        const nextNode = String(this._elements.nodeSelect.value);
        if (nextNode !== this.foundryNode) {
          this._invalidateDownstream({ clearSynthesis: true });
        }
        this.foundryNode = nextNode;
      }
      if (this._elements?.presetSelect && typeof this._elements.presetSelect.value === 'string') {
        this.selectedPreset = String(this._elements.presetSelect.value);
      }
    }

    async runSynthesis(overrides = {}) {
      this._syncInputs();
      const source = typeof overrides.verilogSource === 'string' ? overrides.verilogSource : this._verilogSource;
      const clockPeriodNs = positiveOrDefault(overrides.clockPeriodNs, this.clockPeriodNs);
      const foundryNode = overrides.foundryNode || this.foundryNode;
      // FIP-25: an explicit custom skew rides along so the main process embeds a
      // signoff computed with it (and same-period retargets keep applying it).
      const clockSkewNs =
        Number.isFinite(overrides.clockSkewNs) && overrides.clockSkewNs >= 0
          ? overrides.clockSkewNs
          : this.signoffSkewNs;
      this.clockPeriodNs = clockPeriodNs;
      this.foundryNode = foundryNode;
      this.signoffSkewNs = clockSkewNs;

      const synthFn = this._resolveApiMethod(['synthesizeVerilog', 'synthesize_verilog', 'synthesize']);
      if (!synthFn) {
        const err = { success: false, error: 'synthesizeVerilog IPC method is unavailable.' };
        this._setStatus(err.error, 'error');
        return err;
      }

      const epoch = this._designEpoch || 0;
      this._setStatus(`Synthesizing RTL (${foundryNode}, target ${clockPeriodNs} ns)...`, 'info');
      const synthOptions = { clockPeriodNs, foundryNode };
      if (Number.isFinite(clockSkewNs)) {
        synthOptions.clockSkewNs = clockSkewNs;
      }
      const result = await synthFn(source, synthOptions);
      if (epoch !== (this._designEpoch || 0)) {
        return { success: false, stale: true, error: 'Superseded by newer design edit.' };
      }
      if (!result || result.success !== true) {
        const msg = result?.error?.message || result?.error || 'Verilog synthesis failed.';
        if (this._elements?.synthesisSlot) {
          this._elements.synthesisSlot.textContent = `Synthesis failed: ${msg}`;
        }
        this._setStatus(`Synthesis error: ${msg}`, 'error');
        return result || { success: false, error: msg };
      }

      this._invalidateDownstream({ clearSynthesis: false });
      this.lastSynthesis = result;
      this.lastSignoff = result.signoff || null;
      if (this.resultView && typeof this.resultView.resolveSignoff === 'function') {
        const signoffOptions = { clockPeriodNs, ...(Number.isFinite(clockSkewNs) ? { clockSkewNs } : {}) };
        const resolved = this.resultView.resolveSignoff(result, signoffOptions);
        if (resolved?.signoff) {
          this.lastSignoff = resolved.signoff;
        }
      }

      const doc = this._resolveDoc();
      if (doc && this._elements?.synthesisSlot && this.resultView?.renderVerilogResult) {
        this.resultView.renderVerilogResult(result, doc, this._elements.synthesisSlot, {
          clockPeriodNs,
          foundryNode,
          ...(Number.isFinite(clockSkewNs) ? { clockSkewNs } : {})
        });
      }

      const fmaxMhz = this.lastSignoff?.maxFrequencyMHz;
      const fmax = Number.isFinite(fmaxMhz) ? ` | fmax ${fmaxMhz} MHz` : '';
      const fmaxSanity =
        typeof this.resultView?.fmaxSanityWarning === 'function' ? this.resultView.fmaxSanityWarning(fmaxMhz) : null;
      const fmaxSanitySuffix = fmaxSanity ? ` | Fmax sanity: ${fmaxSanity}.` : '';
      this._setStatus(
        `Synthesized ${result.moduleName || 'module'}: ${result.gateCount} gates${fmax}.${fmaxSanitySuffix}`,
        fmaxSanity ? 'warn' : 'ok'
      );
      this._emitResult('synthesis', result);
      return result;
    }

    _buildPnrInputs(synth) {
      const gates = Array.isArray(synth?.gates) ? synth.gates : [];
      const cellTypeById = Object.create(null);
      const cells = [];
      let totalWidth = 0;

      for (let i = 0; i < gates.length; i++) {
        const g = gates[i];
        const cellId = typeof g.id === 'string' && g.id ? g.id : `U_${i + 1}`;
        const width = positiveOrDefault(CELL_WIDTH_BY_TYPE[g.cell], 2.2);
        cellTypeById[cellId] = g.cell || 'INV';
        cells.push({ id: cellId, width, height: STD_CELL_HEIGHT_UM });
        totalWidth += width + 0.6;
      }

      const driverByNet = new Map();
      for (const gate of gates) {
        if (gate?.output && gate?.id) driverByNet.set(gate.output, gate.id);
      }

      const seenNetNames = new Set();
      const nets = [];
      for (const gate of gates) {
        const inputs = gate?.inputs || {};
        for (const pinKey of Object.keys(inputs)) {
          const driverId = driverByNet.get(inputs[pinKey]);
          if (driverId && driverId !== gate.id) {
            const netName = `${driverId}->${gate.id}`;
            if (!seenNetNames.has(netName)) {
              seenNetNames.add(netName);
              nets.push({ name: netName, pins: [driverId, gate.id] });
            }
          }
        }
      }

      const coreWidth = Math.max(52, Math.ceil(totalWidth / 3 + 24));
      const rowCapacity = Math.max(12, coreWidth - 10);
      const rowCount = Math.max(5, Math.ceil(totalWidth / rowCapacity) + 2);
      const coreHeight = Math.max(24, rowCount * STD_CELL_HEIGHT_UM + 4);

      return {
        options: {
          coreWidth,
          coreHeight,
          stdCellHeight: STD_CELL_HEIGHT_UM
        },
        cells,
        nets,
        cellTypeById
      };
    }

    _buildShapesFromPlacement(pnrResult, cellTypeById = {}) {
      const shapes = [];
      const placements = pnrResult?.placements || {};
      for (const [cellId, pos] of Object.entries(placements)) {
        shapes.push({
          id: `cellbody-${cellId}`,
          layer: 'N-well',
          x: Number(pos.x.toFixed(4)),
          y: Number(pos.y.toFixed(4)),
          w: Number(pos.width.toFixed(4)),
          h: Number(pos.height.toFixed(4))
        });
        const fingerCount = cellTypeById[cellId] === 'DFF' ? 2 : 1;
        for (let k = 0; k < fingerCount; k++) {
          const px = pos.x + 0.4 + k * 0.9;
          if (px + 0.24 <= pos.x + pos.width - 0.1) {
            shapes.push({
              id: `poly-${cellId}-${k}`,
              layer: 'poly',
              x: Number(px.toFixed(4)),
              y: Number((pos.y + 0.25).toFixed(4)),
              w: 0.24,
              h: Number(Math.max(0.5, pos.height - 0.5).toFixed(4))
            });
          }
        }
      }

      let segCounter = 0;
      const routes = Array.isArray(pnrResult?.routes) ? pnrResult.routes : [];
      for (const net of routes) {
        const netLabel = String(net?.net || net?.name || 'net')
          .replace(/[^A-Za-z0-9_.-]/g, '_')
          .slice(0, 32);
        const segs = Array.isArray(net?.segments) ? net.segments : [];
        for (const seg of segs) {
          if (shapes.length >= 1950) break;
          if (![seg.x1, seg.y1, seg.x2, seg.y2].every(Number.isFinite)) continue;
          const dx = Math.abs(seg.x2 - seg.x1);
          const dy = Math.abs(seg.y2 - seg.y1);
          if (dx < 1e-6 && dy < 1e-6) continue;
          const horiz = dx >= dy;
          const layer = seg.layer === 'M2' || seg.layer === 'Metal2' ? 'Metal2' : 'Metal1';
          const x = Math.min(seg.x1, seg.x2) - (horiz ? 0 : 0.2);
          const y = Math.min(seg.y1, seg.y2) - (horiz ? 0.2 : 0);
          const w = Math.max(0.4, dx);
          const h = Math.max(0.4, dy);
          segCounter++;
          shapes.push({
            id: `seg-${segCounter}-${netLabel}`,
            layer,
            x: Number(x.toFixed(4)),
            y: Number(y.toFixed(4)),
            w: Number(w.toFixed(4)),
            h: Number(h.toFixed(4))
          });
        }
        if (shapes.length >= 1950) break;
      }

      return shapes;
    }

    async runPlaceAndRoute(overrides = {}) {
      this._syncInputs();
      if (!this.lastSynthesis || this.lastSynthesis.success !== true) {
        const synthRes = await this.runSynthesis(overrides);
        if (!synthRes || synthRes.success !== true) return synthRes;
      }

      const pnrFn = this._resolveApiMethod(['edaPlaceAndRoute', 'eda_place_and_route', 'placeAndRoute']);
      if (!pnrFn) {
        const err = { success: false, error: 'edaPlaceAndRoute IPC method is unavailable.' };
        this._setStatus(err.error, 'error');
        return err;
      }

      const epoch = this._designEpoch || 0;
      const built = this._buildPnrInputs(this.lastSynthesis);
      const pnrOptions = overrides.options || built.options;
      const cells = overrides.cells || built.cells;
      const nets = overrides.nets || built.nets;

      this._setStatus(`Running 8-layer Place & Route on ${cells.length} cells / ${nets.length} nets...`, 'info');
      const pnrResult = await pnrFn({ options: pnrOptions, cells, nets });
      if (epoch !== (this._designEpoch || 0)) {
        return { success: false, stale: true, error: 'Superseded by newer design edit.' };
      }
      if (!pnrResult || pnrResult.success === false) {
        const msg = pnrResult?.error?.message || pnrResult?.error || 'Place & Route failed.';
        if (this._elements?.layoutSlot) this._elements.layoutSlot.textContent = `Place & Route failed: ${msg}`;
        this._setStatus(`P&R error: ${msg}`, 'error');
        return pnrResult || { success: false, error: msg };
      }

      const shapes = Array.isArray(overrides.shapes)
        ? overrides.shapes
        : this._buildShapesFromPlacement(pnrResult, built.cellTypeById);

      this._cleanupSlotListeners('drc');
      this.lastDrc = null;
      this.lastGdsii = null;
      this.last3D = null;
      this._resetSlotDom(this._elements?.drcSlot);
      this._resetSlotDom(this._elements?.gdsSlot);
      this._resetSlotDom(this._elements?.viewportSlot);
      this.lastLayout = {
        foundryNode: this.foundryNode,
        coreWidth: pnrResult.coreWidth,
        coreHeight: pnrResult.coreHeight,
        stdCellHeight: pnrOptions.stdCellHeight,
        cells,
        nets,
        cellTypeById: built.cellTypeById,
        synthesisResult: this.lastSynthesis,
        placementResult: pnrResult,
        placements: pnrResult.placements,
        routes: pnrResult.routes,
        shapes
      };

      const doc = this._resolveDoc();
      let rendered = null;
      if (doc && this._elements?.layoutSlot && this.resultView?.renderEdaLayoutResult) {
        this._cleanupSlotListeners('layout');
        rendered = this.resultView.renderEdaLayoutResult(
          {
            placements: pnrResult.placements,
            routes: pnrResult.routes,
            coreWidthUm: pnrResult.coreWidth,
            coreHeightUm: pnrResult.coreHeight,
            shapes,
            drcResult: this.lastDrc,
            options: { replace: true }
          },
          doc,
          this._elements.layoutSlot
        );
        if (rendered?.canvas) {
          this.lastCanvas = rendered.canvas;
          this._hookCanvasClickFeedback(rendered.canvas);
        }
      }

      const placedCount = pnrResult.cellsPlacedCount ?? cells.length;
      const routedCount = pnrResult.netsRoutedCount ?? nets.length;
      this._setStatus(
        `P&R complete: placed ${placedCount} cells, routed ${routedCount} nets (${pnrResult.coreWidth}x${pnrResult.coreHeight} µm).`,
        'ok'
      );
      const output = { ...pnrResult, layout: this.lastLayout, canvas: rendered?.canvas || null };
      this._emitResult('placeAndRoute', output);
      return output;
    }

    _hookCanvasClickFeedback(canvasEl) {
      this._cleanupSlotListeners('layout');
      if (!canvasEl || typeof canvasEl.addEventListener !== 'function') return;
      this._trackSlotListener('layout', canvasEl, 'click', () => {
        const selectedId = canvasEl.edaLayoutState?.selectedViolationId ?? null;
        if (selectedId) {
          this._setStatus(`Selected DRC violation ${selectedId} on layout canvas.`, 'info');
        }
      });
    }

    async runDrc(overrides = {}) {
      this._syncInputs();
      if (!this.lastLayout && !Array.isArray(overrides.shapes)) {
        const pnrRes = await this.runPlaceAndRoute();
        if (!pnrRes || pnrRes.success === false) return pnrRes;
      }

      const drcFn = this._resolveApiMethod(['runDRC', 'run_drc', 'runDrc']);
      if (!drcFn) {
        const err = { success: false, error: 'runDRC IPC method is unavailable.' };
        this._setStatus(err.error, 'error');
        return err;
      }

      const epoch = this._designEpoch || 0;
      const shapes = (Array.isArray(overrides.shapes) ? overrides.shapes : this.lastLayout.shapes).slice(0, 2000);
      const rawRules = overrides.rules || this.drcRules;
      const rules = {
        minWidth: Number.isFinite(rawRules.minWidth) ? rawRules.minWidth : DEFAULT_DRC_RULES.minWidth,
        minSpacing: Number.isFinite(rawRules.minSpacing) ? rawRules.minSpacing : DEFAULT_DRC_RULES.minSpacing,
        minArea: Number.isFinite(rawRules.minArea) ? rawRules.minArea : DEFAULT_DRC_RULES.minArea
      };

      this._setStatus(`Running DRC screen on ${shapes.length} layout rectangles...`, 'info');
      const drcResult = await drcFn(shapes, rules);
      if (epoch !== (this._designEpoch || 0)) {
        return { success: false, stale: true, error: 'Superseded by newer design edit.' };
      }
      if (!drcResult || drcResult.success !== true) {
        const msg = drcResult?.error?.message || drcResult?.error || 'DRC screen failed.';
        if (this._elements?.drcSlot) this._elements.drcSlot.textContent = `DRC screen failed: ${msg}`;
        this._setStatus(`DRC error: ${msg}`, 'error');
        return drcResult || { success: false, error: msg };
      }

      this.lastDrc = drcResult;

      // Refresh layout canvas so violation outlines match the latest DRC run.
      const doc = this._resolveDoc();
      if (this.lastLayout) {
        this.lastLayout.shapes = shapes;
      }
      if (doc && this.lastLayout && this._elements?.layoutSlot && this.resultView?.renderEdaLayoutResult) {
        this._cleanupSlotListeners('layout');
        const rerendered = this.resultView.renderEdaLayoutResult(
          {
            placements: this.lastLayout.placements,
            routes: this.lastLayout.routes,
            coreWidthUm: this.lastLayout.coreWidth,
            coreHeightUm: this.lastLayout.coreHeight,
            shapes,
            drcResult,
            options: { replace: true }
          },
          doc,
          this._elements.layoutSlot
        );
        if (rerendered?.canvas) {
          this.lastCanvas = rerendered.canvas;
          this._hookCanvasClickFeedback(rerendered.canvas);
        }
      }

      if (doc && this._elements?.drcSlot) {
        this._renderDrcSlot(doc, drcResult);
      }

      this._setStatus(
        `DRC screen complete: ${drcResult.totalShapesChecked} rectangles checked, ${drcResult.violationCount} violations.`,
        drcResult.violationCount === 0 ? 'ok' : 'warn'
      );
      this._emitResult('drc', drcResult);
      return drcResult;
    }

    _renderDrcSlot(doc, drcResult) {
      this._cleanupSlotListeners('drc');
      const slot = this._elements.drcSlot;
      const cardHost = doc.createElement('div');
      cardHost.className = 'eda-drc-card-host';
      if (this.resultView?.renderDrcResult) {
        this.resultView.renderDrcResult(drcResult, doc, cardHost);
      } else {
        cardHost.textContent = `Checked ${drcResult.totalShapesChecked} shapes, violations: ${drcResult.violationCount}`;
      }

      const listHost = doc.createElement('div');
      listHost.className = 'eda-drc-violation-list';

      const modelViolations = this.lastCanvas?.edaLayoutState?.layoutModel?.violations || [];
      const rawViolations = Array.isArray(drcResult.violations) ? drcResult.violations : [];
      if (rawViolations.length === 0) {
        const cleanMsg = doc.createElement('div');
        cleanMsg.className = 'eda-drc-clean';
        cleanMsg.textContent = '0 DRC rule violations flagged for the active rule thresholds.';
        listHost.appendChild(cleanMsg);
      } else {
        rawViolations.slice(0, 50).forEach((v, idx) => {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-secondary eda-drc-violation-btn';
          setAttr(btn, 'type', 'button');
          const shapeTag = v.shapeId || (Array.isArray(v.shapeIds) ? v.shapeIds.join('+') : 'shape');
          btn.textContent = `Highlight [${idx + 1}] ${v.type} on ${v.layer} (${shapeTag})`;
          const expectedSuffix = `:${v.type}:${shapeTag}`;
          const modelEntry =
            modelViolations.find((mv) => typeof mv.id === 'string' && mv.id.endsWith(expectedSuffix)) ||
            modelViolations.find((mv) => mv.shapeId && v.shapeId && mv.shapeId === v.shapeId && mv.type === v.type) ||
            modelViolations[idx] ||
            null;
          this._trackSlotListener('drc', btn, 'click', () => {
            if (this.lastCanvas && modelEntry && this.resultView?.highlightDrcViolation) {
              this.resultView.highlightDrcViolation(this.lastCanvas, modelEntry.id);
              this._setStatus(`Highlighted DRC error ${modelEntry.id} (${v.type}).`, 'info');
            }
          });
          listHost.appendChild(btn);
        });
      }

      replaceDomChildren(slot, [cardHost, listHost]);
    }

    _estimateRoutedWireLengthUm() {
      const routes = Array.isArray(this.lastLayout?.routes) ? this.lastLayout.routes : [];
      let maxNet = 0;
      for (const net of routes) {
        let netLen = 0;
        for (const seg of net?.segments || []) {
          if ([seg.x1, seg.y1, seg.x2, seg.y2].every(Number.isFinite)) {
            netLen += Math.abs(seg.x2 - seg.x1) + Math.abs(seg.y2 - seg.y1);
          }
        }
        if (netLen > maxNet) maxNet = netLen;
      }
      const bounded = Math.min(45.0, Math.max(8.0, maxNet || 16.0));
      return Number(bounded.toFixed(3));
    }

    async runMcmmAndSi(overrides = {}) {
      this._syncInputs();
      if (!this.lastSynthesis || this.lastSynthesis.success !== true) {
        const synthRes = await this.runSynthesis();
        if (!synthRes || synthRes.success !== true) return synthRes;
      }

      const mcmmFn = this._resolveApiMethod(['runMcmmSTA', 'run_mcmm_sta', 'runMcmmSta']);
      const pexFn = this._resolveApiMethod(['extractPex3D', 'extract_pex_3d', 'extractPex']);
      const siIrFn = this._resolveApiMethod([
        'evaluateSignalIntegrityPower',
        'evaluate_signal_integrity_power',
        'evaluateSiIr'
      ]);

      const clockPeriodNs = positiveOrDefault(overrides.clockPeriodNs ?? this.clockPeriodNs, DEFAULT_CLOCK_PERIOD_NS);
      const signoff = this.lastSignoff || this.lastSynthesis?.signoff || null;
      const logicDelayTypNs = positiveOrDefault(
        overrides.logicDelayTypNs,
        signoff?.status === 'computed' && Number.isFinite(signoff.criticalPathDelayNs)
          ? Math.max(0.02, signoff.criticalPathDelayNs)
          : 0.25
      );
      const corners =
        Array.isArray(overrides.corners) && overrides.corners.length > 0 ? overrides.corners : DEFAULT_MCMM_CORNERS;

      const epoch = this._designEpoch || 0;
      this._setStatus('Running MCMM STA, 3D PEX, Crosstalk & IR-Drop checks...', 'info');

      let mcmm = null;
      if (mcmmFn) {
        mcmm = await mcmmFn({
          clockPeriodNs,
          logicDelayTypNs,
          clockSkewNs: Number.isFinite(overrides.clockSkewNs) ? overrides.clockSkewNs : 0.015,
          tCqTypNs: 0.045,
          tSetupTypNs: 0.025,
          tHoldTypNs: 0.015,
          corners
        });
        if (epoch !== (this._designEpoch || 0)) {
          return { success: false, stale: true, error: 'Superseded by newer design edit.' };
        }
      }

      let pex = null;
      const wireLengthUm = this._estimateRoutedWireLengthUm();
      if (pexFn) {
        pex = await pexFn({
          lengthUm: wireLengthUm,
          widthUm: 0.32,
          thicknessUm: 0.36,
          spacingUm: 0.56,
          dielectricHeightUm: 0.32,
          dielectricPermittivity: 3.9,
          resistivityOhmM: 2.8e-8
        });
        if (epoch !== (this._designEpoch || 0)) {
          return { success: false, stale: true, error: 'Superseded by newer design edit.' };
        }
      }

      const pexData = pex?.result || pex || null;
      const couplingFf = positiveOrDefault(pexData?.capacitanceCouplingFf, 6.5);
      const groundFf = positiveOrDefault((pexData?.capacitanceAreaFf || 0) + (pexData?.capacitanceFringeFf || 0), 28.0);
      const wireResOhms = positiveOrDefault(pexData?.resistanceOhms, 18.0);

      let signalIntegrity = null;
      let powerIntegrity = null;
      if (siIrFn) {
        signalIntegrity = await siIrFn({
          kind: 'signal',
          vdd: 1.8,
          aggressorVoltageSwingV: 1.8,
          aggressorTransitionTimePs: 45.0,
          couplingCapacitanceFf: couplingFf,
          victimGroundCapacitanceFf: groundFf,
          victimDriverResistanceOhms: 120 + wireResOhms,
          noiseMarginThresholdV: 0.45,
          pulseWidthTimeConstantFactor: 1.2
        });
        if (epoch !== (this._designEpoch || 0)) {
          return { success: false, stale: true, error: 'Superseded by newer design edit.' };
        }

        const gateCount = Math.max(1, Number(this.lastSynthesis?.gateCount) || 8);
        const baseCurrentA = Number((gateCount * 1.5e-5).toFixed(7));
        powerIntegrity = await siIrFn({
          kind: 'power',
          vdd: 1.8,
          maxDropThresholdPercent: 5.0,
          metalThickness: 3.6e-7,
          rows: 3,
          cols: 3,
          pitchX: 20e-6,
          pitchY: 20e-6,
          sheetRho: 0.08,
          wireWidth: 1.2e-6,
          padNodeIds: [0, 8],
          currentLoads: [
            { nodeId: 1, current: baseCurrentA },
            { nodeId: 4, current: Number((baseCurrentA * 1.5).toFixed(7)) },
            { nodeId: 5, current: baseCurrentA },
            { nodeId: 7, current: baseCurrentA }
          ]
        });
        if (epoch !== (this._designEpoch || 0)) {
          return { success: false, stale: true, error: 'Superseded by newer design edit.' };
        }
      }

      this.lastMcmm = mcmm;
      this.lastPex = pex;
      this.lastSignalIntegrity = signalIntegrity;
      this.lastPowerIntegrity = powerIntegrity;

      const summary = this._computeMcmmSiSummary({ mcmm, signalIntegrity, powerIntegrity });

      const doc = this._resolveDoc();
      if (doc && this._elements?.signoffSlot) {
        this._renderMcmmSiSlot(doc, { mcmm, pex, signalIntegrity, powerIntegrity, summary });
      }

      this._setStatus(
        `MCMM/SI complete: WNS ${formatFixed(summary.wnsNs, 4)} ns | TNS ${formatFixed(summary.tnsNs, 4)} ns | IR drop ${formatFixed(summary.irDropMv, 3)} mV | Crosstalk ${formatFixed(summary.crosstalkMv, 2)} mV.`,
        'ok'
      );
      const output = { success: true, mcmm, pex, signalIntegrity, powerIntegrity, summary };
      this._emitResult('mcmmAndSi', output);
      return output;
    }

    _computeMcmmSiSummary({ mcmm, signalIntegrity, powerIntegrity }) {
      const mcmmRes = mcmm?.result || null;
      const cornerResults = Array.isArray(mcmmRes?.cornerResults) ? mcmmRes.cornerResults : [];
      const allSlacks = [];
      let tnsNs = 0;
      for (const c of cornerResults) {
        if (Number.isFinite(c.setupSlackNs)) {
          allSlacks.push(c.setupSlackNs);
          if (c.setupSlackNs < 0) tnsNs += c.setupSlackNs;
        }
        if (Number.isFinite(c.holdSlackNs)) {
          allSlacks.push(c.holdSlackNs);
          if (c.holdSlackNs < 0) tnsNs += c.holdSlackNs;
        }
      }
      const wnsNs = allSlacks.length > 0 ? Math.min(...allSlacks) : null;
      const maxDropV = powerIntegrity?.maxDrop ?? powerIntegrity?.outputData?.maxDrop;
      const peakGlitchV = signalIntegrity?.peakGlitchVoltageV ?? signalIntegrity?.outputData?.peakGlitchVoltageV;
      const irDropMv = Number.isFinite(maxDropV) ? Number((maxDropV * 1000).toFixed(4)) : null;
      const crosstalkMv = Number.isFinite(peakGlitchV) ? Number((peakGlitchV * 1000).toFixed(3)) : null;
      return {
        wnsNs: wnsNs !== null ? Number(wnsNs.toFixed(4)) : null,
        tnsNs: cornerResults.length > 0 ? Number(tnsNs.toFixed(4)) : null,
        irDropMv,
        crosstalkMv
      };
    }

    _renderMcmmSiSlot(doc, data) {
      const card = doc.createElement('div');
      card.className = 'telemetry-card eda-mcmm-card';
      const siPct =
        data.signalIntegrity?.peakGlitchPercentageVDD ?? data.signalIntegrity?.outputData?.peakGlitchPercentageVDD;
      const siThresh =
        data.signalIntegrity?.thresholdComparison ?? data.signalIntegrity?.outputData?.thresholdComparison;
      const piPct = data.powerIntegrity?.dropPercent ?? data.powerIntegrity?.outputData?.dropPercent;
      const piWorst = data.powerIntegrity?.worstNodeId ?? data.powerIntegrity?.outputData?.worstNodeId;
      const rows = [
        ['MCMM Worst Negative Slack (WNS)', data.summary.wnsNs !== null ? `${data.summary.wnsNs} ns` : 'Unavailable'],
        ['MCMM Total Negative Slack (TNS)', data.summary.tnsNs !== null ? `${data.summary.tnsNs} ns` : 'Unavailable'],
        ['MCMM Verdict', data.mcmm?.result?.verdict || (data.mcmm ? 'Evaluated' : 'API unavailable')],
        [
          // FIP-28 skew-convention label: MCMM penalizes setup with positive skew
          // (required = T - setup - skew), the opposite basis of the signoff
          // card (required = T + skew - setup). Label the basis next to the
          // values so the two panels are never compared with a mixed convention.
          'Skew basis',
          'penalizing (MCMM): setup required = T - setup - skew'
        ],
        [
          '3D PEX Total Capacitance / Elmore',
          data.pex?.result
            ? `${formatFixed(data.pex.result.totalCapacitanceFf, 2)} fF | ${formatFixed(data.pex.result.elmoreDelayPs, 3)} ps (${formatFixed(data.pex.result.resistanceOhms, 2)} Ω)`
            : 'Unavailable'
        ],
        [
          'Signal Integrity Crosstalk Glitch',
          data.signalIntegrity?.success
            ? `${formatFixed(data.summary.crosstalkMv, 2)} mV (${formatFixed(siPct, 1)}% VDD, ${siThresh || 'checked'})`
            : 'Unavailable'
        ],
        [
          'Power Grid IR Drop',
          data.powerIntegrity?.success
            ? `${formatFixed(data.summary.irDropMv, 3)} mV (${formatFixed(piPct, 3)}% VDD, worst node ${piWorst})`
            : 'Unavailable'
        ]
      ];

      for (const [label, value] of rows) {
        const row = doc.createElement('div');
        row.className = 'telemetry-row';
        const lSpan = doc.createElement('span');
        lSpan.className = 'telemetry-label';
        lSpan.textContent = label;
        const vSpan = doc.createElement('span');
        vSpan.className = 'telemetry-value';
        vSpan.textContent = value;
        row.appendChild(lSpan);
        row.appendChild(vSpan);
        card.appendChild(row);
      }

      const corners = data.mcmm?.result?.cornerResults || [];
      if (corners.length > 0) {
        const cornersBox = doc.createElement('div');
        cornersBox.className = 'eda-mcmm-corners';
        for (const c of corners) {
          const line = doc.createElement('div');
          line.className = 'eda-mcmm-corner-row';
          line.textContent = `${c.corner} (${c.voltage}V, ${c.temperatureC}°C): setup ${formatFixed(c.setupSlackNs, 4)} ns, hold ${formatFixed(c.holdSlackNs, 4)} ns`;
          cornersBox.appendChild(line);
        }
        card.appendChild(cornersBox);
      }

      replaceDomChildren(this._elements.signoffSlot, [card]);
    }

    _renderGdsSlot(doc, gdsInfo) {
      if (!doc || !this._elements?.gdsSlot || !gdsInfo) return;
      const card = doc.createElement('div');
      card.className = 'telemetry-card eda-gds-card';
      const headerLen = Array.isArray(gdsInfo.headerBytes) ? gdsInfo.headerBytes[0] : null;
      const headerType = Array.isArray(gdsInfo.headerBytes) ? gdsInfo.headerBytes[1] : null;
      const headerVersion =
        (Array.isArray(gdsInfo.headerBytes) ? gdsInfo.headerBytes[2] : null) ??
        gdsInfo.recordSummary?.headerVersion ??
        600;
      const rows = [
        ['GDSII File', gdsInfo.filename || `${gdsInfo.topCell || 'SKY130_TOP'}.gds`],
        ['Library / Top Cell', `${gdsInfo.libName} / ${gdsInfo.topCell}`],
        ['Serialized Byte Count', `${gdsInfo.sizeBytes} bytes`],
        ['Polygons (BOUNDARY)', `${gdsInfo.recordSummary?.boundaryCount ?? gdsInfo.polygonCount ?? 0}`],
        [
          'Stream Header',
          `len=${headerLen ?? 6}, rec=0x${(headerType ?? 2).toString(16).padStart(4, '0')}, ver=${headerVersion}`
        ],
        ['Browser Download', gdsInfo.downloaded ? 'Triggered' : 'Binary buffer ready']
      ];
      for (const [label, value] of rows) {
        const row = doc.createElement('div');
        row.className = 'telemetry-row';
        const lSpan = doc.createElement('span');
        lSpan.className = 'telemetry-label';
        lSpan.textContent = label;
        const vSpan = doc.createElement('span');
        vSpan.className = 'telemetry-value';
        vSpan.textContent = value;
        row.appendChild(lSpan);
        row.appendChild(vSpan);
        card.appendChild(row);
      }
      replaceDomChildren(this._elements.gdsSlot, [card]);
    }

    _renderViewport3dSlot(doc, summary) {
      if (!doc || !this._elements?.viewportSlot || !summary) return;
      const card = doc.createElement('div');
      card.className = 'telemetry-card eda-3d-card';
      const metadata = summary.metadata || {};
      const vertexCount = metadata?.vertexCount ?? summary.geometry?.attributes?.position?.count ?? 0;
      const rows = [
        ['3D Scene Solid', summary.dieName || 'Sky130 Die Stack'],
        ['Watertight Mesh Check', metadata?.watertight ? 'Watertight (0 boundary edges)' : 'Experimental mesh'],
        ['Geometry Complexity', `${vertexCount} vertices | ${metadata?.triangleCount ?? 'N/A'} triangles`],
        [
          'Die / Standard Cells',
          `${metadata?.coreWidthUm ?? this.lastLayout?.coreWidth ?? 0}x${metadata?.coreHeightUm ?? this.lastLayout?.coreHeight ?? 0} µm | ${metadata?.standardCellCount ?? 0} cells`
        ]
      ];
      for (const [label, value] of rows) {
        const row = doc.createElement('div');
        row.className = 'telemetry-row';
        const lSpan = doc.createElement('span');
        lSpan.className = 'telemetry-label';
        lSpan.textContent = label;
        const vSpan = doc.createElement('span');
        vSpan.className = 'telemetry-value';
        vSpan.textContent = value;
        row.appendChild(lSpan);
        row.appendChild(vSpan);
        card.appendChild(row);
      }
      replaceDomChildren(this._elements.viewportSlot, [card]);
    }

    restoreCachedResults(cached) {
      if (!cached || typeof cached !== 'object' || !this._elements) return;
      this.lastSynthesis = cached.lastSynthesis || null;
      this.lastSignoff = cached.lastSignoff || null;
      this.lastLayout = cached.lastLayout || null;
      this.lastDrc = cached.lastDrc || null;
      this.lastMcmm = cached.lastMcmm || null;
      this.lastPex = cached.lastPex || null;
      this.lastSignalIntegrity = cached.lastSignalIntegrity || null;
      this.lastPowerIntegrity = cached.lastPowerIntegrity || null;
      this.lastGdsii = cached.lastGdsii || null;
      this.last3D = cached.last3D || null;

      const doc = this._resolveDoc();
      if (!doc) return;
      if (this.lastSynthesis && this._elements.synthesisSlot && this.resultView?.renderVerilogResult) {
        this.resultView.renderVerilogResult(this.lastSynthesis, doc, this._elements.synthesisSlot, {
          clockPeriodNs: this.clockPeriodNs,
          foundryNode: this.foundryNode,
          ...(Number.isFinite(this.signoffSkewNs) ? { clockSkewNs: this.signoffSkewNs } : {})
        });
      }
      if (this.lastLayout && this._elements.layoutSlot && this.resultView?.renderEdaLayoutResult) {
        this._cleanupSlotListeners('layout');
        const renderedLayout = this.resultView.renderEdaLayoutResult(
          {
            placements: this.lastLayout.placements,
            routes: this.lastLayout.routes,
            coreWidthUm: this.lastLayout.coreWidth,
            coreHeightUm: this.lastLayout.coreHeight,
            shapes: this.lastLayout.shapes,
            drcResult: this.lastDrc,
            options: { replace: true }
          },
          doc,
          this._elements.layoutSlot
        );
        if (renderedLayout?.canvas) {
          this.lastCanvas = renderedLayout.canvas;
          this._hookCanvasClickFeedback(renderedLayout.canvas);
        }
      }
      if (this.lastDrc && this._elements.drcSlot) {
        this._renderDrcSlot(doc, this.lastDrc);
      }
      if (
        (this.lastMcmm || this.lastPex || this.lastSignalIntegrity || this.lastPowerIntegrity) &&
        this._elements.signoffSlot
      ) {
        const summary = this._computeMcmmSiSummary({
          mcmm: this.lastMcmm,
          signalIntegrity: this.lastSignalIntegrity,
          powerIntegrity: this.lastPowerIntegrity
        });
        this._renderMcmmSiSlot(doc, {
          mcmm: this.lastMcmm,
          pex: this.lastPex,
          signalIntegrity: this.lastSignalIntegrity,
          powerIntegrity: this.lastPowerIntegrity,
          summary
        });
      }
      if (this.lastGdsii && this._elements.gdsSlot) {
        this._renderGdsSlot(doc, this.lastGdsii);
      }
      if (this.last3D && this._elements.viewportSlot) {
        this._renderViewport3dSlot(doc, this.last3D);
      }
      if (cached.lastStatus) {
        this._setStatus(cached.lastStatus, 'info');
      }
    }

    _buildGdsPolygonsFallback(layout) {
      const polygons = [];
      const coreW = positiveOrDefault(layout?.coreWidth, 60);
      const coreH = positiveOrDefault(layout?.coreHeight, 24);
      const rectPoly = (layer, datatype, xUm, yUm, wUm, hUm) => {
        const x0 = Math.round(xUm * 1000);
        const y0 = Math.round(yUm * 1000);
        const x1 = Math.max(x0 + 1, Math.round((xUm + wUm) * 1000));
        const y1 = Math.max(y0 + 1, Math.round((yUm + hUm) * 1000));
        polygons.push({
          layer,
          datatype,
          points: [
            { x: x0, y: y0 },
            { x: x1, y: y0 },
            { x: x1, y: y1 },
            { x: x0, y: y1 },
            { x: x0, y: y0 }
          ]
        });
      };

      // Substrate (64/0) + power straps on M3 (70/20)
      rectPoly(64, 0, 0, 0, coreW, coreH);
      for (let y = 4; y < coreH && polygons.length < 9000; y += 8) {
        rectPoly(70, 20, 0, y, coreW, 0.9);
      }

      const layerTag = { 'N-well': [64, 20], poly: [66, 20], Metal1: [68, 20], Metal2: [69, 20] };
      for (const s of layout?.shapes || []) {
        if (polygons.length >= 9000) break;
        const tag = layerTag[s.layer] || [68, 20];
        rectPoly(tag[0], tag[1], s.x, s.y, s.w, s.h);
      }
      return polygons;
    }

    async exportGdsii(overrides = {}) {
      this._syncInputs();
      if (!this.lastLayout) {
        const pnrRes = await this.runPlaceAndRoute();
        if (!pnrRes || pnrRes.success === false) return pnrRes;
      }

      const gdsFn = this._resolveApiMethod(['exportGdsii', 'export_gdsii', 'exportGds']);
      if (!gdsFn) {
        const err = { success: false, error: 'exportGdsii IPC method is unavailable.' };
        this._setStatus(err.error, 'error');
        return err;
      }

      const epoch = this._designEpoch || 0;
      let polygons = Array.isArray(overrides.polygons) ? overrides.polygons : null;
      if (!polygons) {
        const Generator = this._resolveSiliconLayoutGenerator();
        if (Generator) {
          try {
            const gen = new Generator({
              synthesisResult: this.lastSynthesis,
              pnrResult: this.lastLayout.placementResult,
              coreWidthUm: this.lastLayout.coreWidth,
              coreHeightUm: this.lastLayout.coreHeight
            });
            const siLayout = gen.generateLayout();
            polygons = gen.toGdsPolygons(siLayout, { maxPolygons: 9000 });
          } catch (_) {
            polygons = null;
          }
        }
      }
      if (!Array.isArray(polygons) || polygons.length === 0) {
        polygons = this._buildGdsPolygonsFallback(this.lastLayout);
      }

      const libName = sanitizeGdsName(
        overrides.libName || this.lastSynthesis?.moduleName || 'SKY130_CMOS_DIE',
        44,
        'SKY130_CMOS_DIE'
      );
      const topCell = sanitizeGdsName(overrides.topCell || 'SKY130_TOP', 32, 'SKY130_TOP');

      this._setStatus(`Serializing ${polygons.length} polygons to binary GDSII (${topCell}.gds)...`, 'info');
      const res = await gdsFn({
        libName,
        userUnits: 1e-6,
        dbUnits: 1e-9,
        topCell,
        polygons
      });
      if (epoch !== (this._designEpoch || 0)) {
        return { success: false, stale: true, error: 'Superseded by newer design edit.' };
      }

      if (!res || res.success !== true) {
        const msg = res?.error?.message || res?.error || 'GDSII export failed.';
        if (this._elements?.gdsSlot) this._elements.gdsSlot.textContent = `GDSII export failed: ${msg}`;
        this._setStatus(`GDSII error: ${msg}`, 'error');
        return res || { success: false, error: msg };
      }

      const bytes = res.bytes instanceof Uint8Array ? res.bytes : decodeBase64ToBytes(res.base64);
      const filename = `${topCell}.gds`;
      let downloaded = false;

      const doc = this._resolveDoc();
      if (
        bytes &&
        doc &&
        typeof Blob !== 'undefined' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        let blobUrl = null;
        try {
          const blob = new Blob([bytes], { type: 'application/octet-stream' });
          blobUrl = URL.createObjectURL(blob);
          const anchor = doc.createElement('a');
          anchor.href = blobUrl;
          anchor.download = filename;
          setAttr(anchor, 'download', filename);
          if (anchor.style) anchor.style.display = 'none';
          if (doc.body && typeof doc.body.appendChild === 'function') {
            doc.body.appendChild(anchor);
          }
          if (typeof anchor.click === 'function') {
            anchor.click();
            downloaded = true;
          }
          if (anchor.parentNode && typeof anchor.parentNode.removeChild === 'function') {
            anchor.parentNode.removeChild(anchor);
          }
        } catch (_) {
          // Download trigger is optional in headless DOM test harnesses.
        } finally {
          if (blobUrl && typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(blobUrl);
          }
        }
      }

      const headerLen = readUint16BE(bytes, 0);
      const headerType = readUint16BE(bytes, 2);
      const headerVersion = readInt16BE(bytes, 4) ?? res.recordSummary?.headerVersion ?? 600;

      const gdsInfo = {
        ...res,
        libName: res.libName || libName,
        topCell: res.topCell || topCell,
        polygonCount: res.polygonCount ?? polygons.length,
        recordSummary: res.recordSummary || {
          headerVersion,
          structureCount: 1,
          boundaryCount: polygons.length
        },
        headerBytes: headerLen !== null && headerType !== null ? [headerLen, headerType, headerVersion] : null,
        filename,
        downloaded,
        bytes
      };
      this.lastGdsii = gdsInfo;

      if (doc && this._elements?.gdsSlot) {
        this._renderGdsSlot(doc, gdsInfo);
      }

      this._setStatus(
        `Exported ${filename} (${gdsInfo.sizeBytes} bytes, ${gdsInfo.polygonCount} BOUNDARY polygons).`,
        'ok'
      );
      this._emitResult('exportGdsii', gdsInfo);
      return gdsInfo;
    }

    async push3DToViewport(overrides = {}) {
      this._syncInputs();
      if (!this.lastLayout) {
        const pnrRes = await this.runPlaceAndRoute();
        if (!pnrRes || pnrRes.success === false) return pnrRes;
      }

      const viewport = overrides.viewport || this.viewport;
      if (!viewport || typeof viewport.loadSolidGeometry !== 'function') {
        const err = { success: false, error: 'Viewport3D.loadSolidGeometry is unavailable.' };
        if (this._elements?.viewportSlot) this._elements.viewportSlot.textContent = err.error;
        this._setStatus(err.error, 'error');
        return err;
      }

      const epoch = this._designEpoch || 0;
      const Generator = overrides.SiliconLayoutGenerator || this._resolveSiliconLayoutGenerator();
      const THREE = overrides.THREE || this._resolveThree();
      let geometry = null;
      let siLayout = null;
      let metadata = null;

      if (Generator) {
        const gen = new Generator({
          synthesisResult: this.lastSynthesis,
          pnrResult: this.lastLayout.placementResult,
          coreWidthUm: this.lastLayout.coreWidth,
          coreHeightUm: this.lastLayout.coreHeight
        });
        siLayout = gen.generateLayout();
        if (THREE && typeof THREE.BufferGeometry === 'function') {
          const built = gen.buildViewportBufferGeometry(THREE, { layout: siLayout });
          geometry = built.geometry;
          metadata = built.metadata;
        } else {
          const dieData = gen.buildDieMeshData(siLayout);
          const m = dieData.combinedMesh;
          const mkAttr = (arr, itemSize) => ({
            array: arr,
            itemSize,
            count: arr.length / itemSize,
            getX: (i) => arr[i * itemSize],
            getY: (i) => arr[i * itemSize + 1],
            getZ: (i) => arr[i * itemSize + 2]
          });
          geometry = {
            attributes: {
              position: mkAttr(m.positions, 3),
              normal: mkAttr(m.normals, 3)
            },
            index: {
              array: m.indices,
              count: m.indices.length,
              getX: (i) => m.indices[i]
            },
            userData: {
              assemblyType: 'sky130-cmos-silicon-die',
              isEngineeringPart: true,
              partNumber: 'SKY130-CMOS-DIE-STACK',
              ...dieData.metadata
            }
          };
          metadata = dieData.metadata;
        }
      } else {
        const proc = buildProceduralDieGeometry(this.lastLayout, THREE);
        geometry = proc.geometry;
        metadata = {
          coreWidthUm: this.lastLayout.coreWidth,
          coreHeightUm: this.lastLayout.coreHeight,
          standardCellCount: Object.keys(this.lastLayout.placements || {}).length,
          layerCount: proc.layerCount,
          vertexCount: proc.vertexCount,
          triangleCount: proc.triangleCount,
          watertight: true
        };
      }

      if (epoch !== (this._designEpoch || 0)) {
        return { success: false, stale: true, error: 'Superseded by newer design edit.' };
      }

      const dieName = `Sky130 Die Stack (${this.lastSynthesis?.moduleName || this.selectedPreset})`;
      const vpRes = viewport.loadSolidGeometry(geometry, dieName);
      if (vpRes && vpRes.success === false) {
        const msg = vpRes.error || 'Viewport rejected 3D silicon geometry.';
        if (this._elements?.viewportSlot) this._elements.viewportSlot.textContent = msg;
        this._setStatus(msg, 'error');
        return vpRes;
      }

      const summary = {
        success: true,
        dieName,
        geometry,
        siliconLayout: siLayout,
        metadata,
        viewportResult: vpRes
      };
      this.last3D = summary;

      const doc = this._resolveDoc();
      if (doc && this._elements?.viewportSlot) {
        this._renderViewport3dSlot(doc, summary);
      }

      this._setStatus(
        `Pushed 3D silicon die stack to viewport (${geometry.attributes.position.count} vertices).`,
        'ok'
      );
      this._emitResult('push3D', summary);
      return summary;
    }

    destroy() {
      this._designEpoch = (this._designEpoch || 0) + 1;
      this._detachListeners();
      if (this.container) {
        replaceDomChildren(this.container, []);
        if (typeof this.container.replaceChildren !== 'function') {
          this.container.textContent = '';
        }
      }
      this._elements = null;
      this.mounted = false;
      return { success: true };
    }
  }

  EDAStudioUI.PRESETS = EDA_VERILOG_PRESETS;
  EDAStudioUI.PRESET_BY_ID = PRESET_BY_ID;

  if (typeof window !== 'undefined') {
    window.EDAStudioUI = EDAStudioUI;
  }
  if (
    globalScope &&
    typeof globalScope === 'object' &&
    globalScope !== (typeof window !== 'undefined' ? window : null)
  ) {
    globalScope.EDAStudioUI = EDAStudioUI;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { EDAStudioUI };
  }
})(typeof globalThis === 'object' ? globalThis : window);
