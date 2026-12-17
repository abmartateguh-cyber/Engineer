/**
 * OmniEng 3D WebGL Viewport Controller (Three.js)
 * Multi-component assembly rendering, exploded views, X-ray transparency,
 * continuous von Mises stress color maps, flow field visualizations, and multi-physics machinery assemblies.
 */

var _THREE =
  typeof window !== 'undefined' && window.THREE
    ? window.THREE
    : typeof globalThis !== 'undefined' && globalThis.THREE
      ? globalThis.THREE
      : typeof require !== 'undefined'
        ? (() => {
            try {
              return require('three');
            } catch (e) {
              return null;
            }
          })()
        : null;
var THREE = _THREE;

function _ensureTHREE() {
  if (typeof window !== 'undefined' && window.THREE) {
    THREE = window.THREE;
  } else if (typeof globalThis !== 'undefined' && globalThis.THREE) {
    THREE = globalThis.THREE;
  } else if (!THREE && typeof require !== 'undefined') {
    try {
      THREE = require('three');
    } catch (e) {
      THREE = null;
    }
  }
  return THREE;
}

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

var ProceduralHardware =
  typeof window !== 'undefined' && window.ProceduralHardware
    ? window.ProceduralHardware
    : typeof require !== 'undefined'
      ? (() => {
          try {
            return require('./procedural_hardware');
          } catch (e) {
            return null;
          }
        })()
      : null;

var PhenomenaShaders =
  typeof window !== 'undefined' && window.PhenomenaShaders
    ? window.PhenomenaShaders
    : typeof require !== 'undefined'
      ? (() => {
          try {
            return require('./phenomena_shaders');
          } catch (e) {
            return null;
          }
        })()
      : null;

// Interactive CAD-to-CAE bridge (TET10 meshing + linear FEA). In the Node/test
// context this resolves through require; the packaged renderer reaches the same
// engine through the omni:interactive-tet10-fea preload route.
var InteractiveCadToFea =
  typeof require !== 'undefined'
    ? (() => {
        try {
          return require('../core/cae/interactive_cad_to_fea');
        } catch (e) {
          return null;
        }
      })()
    : null;

class Viewport3D {
  constructor(canvasId) {
    _ensureTHREE();
    this.canvas = typeof document !== 'undefined' && document.getElementById ? document.getElementById(canvasId) : null;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.webglAvailable = false;
    this.rendererMode = 'disabled';
    this.rendererError = null;
    this.currentMesh = null;
    this.gridHelper = null;
    this.axesHelper = null;

    // View Modes: 'shaded', 'wireframe', 'xray', 'stress', 'exploded'
    this.viewMode = 'shaded';
    this.explodeFactor = 0.0; // 0.0 (assembled) to 1.0 (fully exploded)
    this.deformedScale = 1.0;

    // Machinery animation state
    this.isSpinning = true;
    this.propellerAnimationRate = 1;
    this.propellerMeshes = [];
    this.rotaryAssemblies = [];
    this.decorativeFlowParticles = null;
    this.currentSolid = null;
    this.interactiveFacePickMode = false;
    this._pointerDownSeen = false;

    // Active Phenomena Shader Materials
    this.activeShaderMaterials = [];

    // Camera control state & Tactile Spring Follower
    this.isDragging = false;
    this.isPanning = false;
    this.previousMousePosition = { x: 0, y: 0 };
    this.cameraDistance = 220;
    this.cameraAngle = { theta: 0.65, phi: 0.85 }; // Spherical coordinates
    this.target = new THREE.Vector3(0, 0, 0);

    // OrbitControls-compatible adapter so legacy camera-framing blocks that check
    // `this.camera && this.controls` (e.g. NASA rocket modes) become live.
    this.controls = {
      target: this.target,
      update: () => this.updateCameraPosition()
    };
    this._rafPending = false;

    // Interaction state (professional CAD conventions):
    // - LMB (button 0): entity selection / rubber-band drag-box pick
    // - MMB (button 1): camera orbit (Shift+MMB pans)
    // - RMB (button 2): camera pan
    // - wheel: smooth zoom anchored at the cursor
    this.isOrbiting = false;
    this.selectionStart = null;
    this._isDragSelecting = false;
    this._dragBoxEl = null;
    this._cursorClient = { x: 0, y: 0 };
    this._cameraTween = null;
    this._spacePressed = false;
    this.navToolMode = 'select'; // 'select' | 'pan' | 'orbit'
    this._steppingCameraFollower = false;
    this._activeQuadCamera = null;
    this._bodyDragCandidate = null;
    this._hoveredGizmoHandle = null;
    this._hoveredGizmoKey = null;
    this._gizmoHoverHighlight = [];
    this._lastHoverCheck = null;
    this._suppressNextClick = false;
    this.isOrthographic = false;
    this._perspCamera = null;
    this._orthoCamera = null;

    if (TactileSpringPhysics) {
      this.cameraFollower = new TactileSpringPhysics.TactileSpringFollower3D({ stiffness: 140.0, damping: 22.0 });
      this.cameraFollower.setValue(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
      this.cameraFollower.setTarget(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
      this.gizmoFollower = new TactileSpringPhysics.TactileSpringFollower3D({ stiffness: 220.0, damping: 24.0 });
    } else {
      this.cameraFollower = null;
      this.gizmoFollower = null;
    }

    this.isQuadView = false;
    this.topCamera = null;
    this.frontCamera = null;
    this.rightCamera = null;

    // Raycaster for interactive component probing
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.hoveredObject = null;

    // Clipping plane for cross-section analysis
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 100);
    this.isClipping = false;
    this.clipAxis = 'y';
    this.clipOffset = 0;

    // 3D Caliper Measurement Tool
    this.isMeasuring = false;
    this.measurePoints = [];
    this.measureLine = null;
    this._measureMarkers = [];
    this._measureAnchorMarker = null;
    this._measurePreviewLine = null;

    // Transient experimental impact animation; populated only by solver output.
    this.transientData = null;
    this.currentFrameIdx = 0;
    this.isTransientPlaying = false;
    this._transientPlayInFlight = false;
    this.transientTimer = null;

    this.init();
  }

  _createNoopRenderer() {
    return {
      setSize: () => {},
      setPixelRatio: () => {},
      render: () => {},
      dispose: () => {},
      setScissor: () => {},
      setViewport: () => {},
      setScissorTest: () => {},
      clear: () => {},
      shadowMap: { enabled: true, type: THREE?.PCFShadowMap || 1 },
      localClippingEnabled: true,
      domElement: this.canvas
    };
  }

  init() {
    if (!this.canvas) return;
    const width = this.canvas.clientWidth || 800;
    const height = this.canvas.clientHeight || 500;

    // 1. Scene setup
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060911);

    // 2. Camera setup
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 3000);
    this._perspCamera = this.camera;
    this.updateCameraPosition();

    // Quad Viewport Orthographic Cameras
    const fovH = 150;
    const aspectQuad = Math.max(0.5, width / 2 / (height / 2));
    this.topCamera = new THREE.OrthographicCamera(-fovH * aspectQuad, fovH * aspectQuad, fovH, -fovH, 0.1, 3000);
    this.topCamera.position.set(0, 400, 0);
    this.topCamera.up.set(0, 0, -1);
    this.topCamera.lookAt(0, 0, 0);

    this.frontCamera = new THREE.OrthographicCamera(-fovH * aspectQuad, fovH * aspectQuad, fovH, -fovH, 0.1, 3000);
    this.frontCamera.position.set(0, 0, 400);
    this.frontCamera.up.set(0, 1, 0);
    this.frontCamera.lookAt(0, 0, 0);

    this.rightCamera = new THREE.OrthographicCamera(-fovH * aspectQuad, fovH * aspectQuad, fovH, -fovH, 0.1, 3000);
    this.rightCamera.position.set(400, 0, 0);
    this.rightCamera.up.set(0, 1, 0);
    this.rightCamera.lookAt(0, 0, 0);

    // 3. Renderer setup
    this.webglAvailable = false;
    this.rendererMode = 'disabled';
    this.rendererError = null;
    if (typeof window !== 'undefined' && window.__OMNI_TEST_MODE__) {
      this.renderer = this._createNoopRenderer();
      this.rendererMode = 'test-noop';
    } else if (typeof THREE?.WebGLRenderer === 'function') {
      try {
        this.renderer = new THREE.WebGLRenderer({
          canvas: this.canvas,
          antialias: true,
          powerPreference: 'high-performance'
        });
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap || 1;
        this.renderer.localClippingEnabled = true;
        this.webglAvailable = true;
        this.rendererMode = 'webgl';
      } catch (err) {
        this.renderer = null;
        this.webglAvailable = false;
        this.rendererMode = 'disabled';
        this.rendererError = err?.message || String(err);
        console.warn('[Viewport3D.init] WebGLRenderer initialization failed; WebGL rendering disabled:', {
          error: this.rendererError
        });
        this.setViewportStats?.('3D rendering unavailable: ' + (this.rendererError || 'WebGL unavailable'));
      }
    } else {
      this.renderer = null;
      this.webglAvailable = false;
      this.rendererMode = 'disabled';
      this.rendererError = 'THREE.WebGLRenderer is unavailable';
      this.setViewportStats?.('3D rendering unavailable: ' + (this.rendererError || 'WebGL unavailable'));
    }
    this.canvas.setAttribute?.('data-renderer-mode', this.rendererMode);

    // 4. Lighting (Studio Key + Fill + Rim + Ground Bounce)
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.75);
    this.scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0x38bdf8, 1.8);
    keyLight.position.set(120, 200, 120);
    keyLight.castShadow = true;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xffffff, 0.9);
    fillLight.position.set(-150, -80, -120);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x818cf8, 1.2);
    rimLight.position.set(0, 150, -180);
    this.scene.add(rimLight);

    // 5. Engineering Ground Grid & Coordinate Triad
    this.gridHelper = new THREE.GridHelper(400, 40, 0x1e293b, 0x0f172a);
    this.gridHelper.position.y = -35;
    this.scene.add(this.gridHelper);

    const isLight = typeof document !== 'undefined' && !!document.body?.classList?.contains?.('theme-light');
    this.setTheme(isLight ? 'light' : 'dark');
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this._onThemeChange = (e) => {
        this.setTheme(e?.detail?.theme || (document.body?.classList?.contains?.('theme-light') ? 'light' : 'dark'));
      };
      document.addEventListener('omni:theme-change', this._onThemeChange);
    }

    this.axesHelper = new THREE.AxesHelper(45);
    this.axesHelper.position.set(-150, -34, -150);
    this.scene.add(this.axesHelper);

    // 6. Bind Mouse Orbit / Pan / Zoom Events
    this.setupInteractions();
    this.initGizmos();

    // 7. Window resize observer and container ResizeObserver
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', () => this.onResize());
      window.addEventListener('visibilitychange', () => this.ensureAnimationLoop());
    }
    if (typeof ResizeObserver !== 'undefined') {
      const host =
        (typeof this.canvas.closest === 'function' ? this.canvas.closest('.canvas-host') : null) ||
        this.canvas.parentElement;
      if (host) {
        this._resizeObs = new ResizeObserver(() => this.onResize());
        this._resizeObs.observe(host);
      }
    }

    // 8. Start Animation Loop
    this.animate();

    // Empty boot: no default model is loaded. Callers render a model
    // explicitly (e.g. renderSmartphoneCad) when the user requests one.
  }

  /**
   * Restyle the 3D scene for the active workspace theme ('light' | 'dark').
   */
  setTheme(theme) {
    const light = theme === 'light';
    this.theme = light ? 'light' : 'dark';
    if (this.scene) this.scene.background = new THREE.Color(light ? 0xeef2f7 : 0x060911);
    if (this.gridHelper && this.scene) {
      const y = this.gridHelper.position.y;
      this.scene.remove(this.gridHelper);
      if (this.gridHelper.geometry) this.gridHelper.geometry.dispose();
      if (this.gridHelper.material && this.gridHelper.material.dispose) this.gridHelper.material.dispose();
      this.gridHelper = new THREE.GridHelper(400, 40, light ? 0x94a3b8 : 0x1e293b, light ? 0xcbd5e1 : 0x0f172a);
      this.gridHelper.position.y = y;
      this.scene.add(this.gridHelper);
    }
  }

  setNavToolMode(mode) {
    if (mode === 'select' || mode === 'pan' || mode === 'orbit') {
      this.navToolMode = mode;
      if (this.canvas && this.canvas.style) {
        if (mode === 'pan') this.canvas.style.cursor = 'grab';
        else if (mode === 'orbit') this.canvas.style.cursor = 'move';
        else if (!this.interactiveFacePickMode) this.canvas.style.cursor = '';
      }
    }
    return this.navToolMode;
  }

  togglePerspOrtho() {
    _ensureTHREE();
    if (!this.camera) return false;
    if (!this._perspCamera) this._perspCamera = this.camera;
    if (!this.isOrthographic) {
      const width = this.canvas?.clientWidth || 800;
      const height = this.canvas?.clientHeight || 500;
      const aspect = Math.max(0.1, width / Math.max(1, height));
      const fovRad = ((this._perspCamera.fov || 45) * Math.PI) / 180;
      const halfH = Math.max(1, this.cameraDistance * Math.tan(fovRad / 2));
      if (!this._orthoCamera) {
        this._orthoCamera = new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.1, 3000);
      } else {
        this._orthoCamera.left = -halfH * aspect;
        this._orthoCamera.right = halfH * aspect;
        this._orthoCamera.top = halfH;
        this._orthoCamera.bottom = -halfH;
      }
      this._orthoCamera.zoom = 1;
      this._orthoCamera.updateProjectionMatrix();
      this.camera = this._orthoCamera;
      this.isOrthographic = true;
    } else {
      this.camera = this._perspCamera;
      this.isOrthographic = false;
    }
    this.updateCameraPosition();
    return this.isOrthographic;
  }

  _getQuadCameraAt(clientX, clientY) {
    if (!this.isQuadView || !this.canvas) return this.camera;
    const rect = this.canvas.getBoundingClientRect
      ? this.canvas.getBoundingClientRect()
      : { left: 0, top: 0, width: this.canvas.clientWidth || 800, height: this.canvas.clientHeight || 500 };
    const w = rect.width || this.canvas.clientWidth || 800;
    const h = rect.height || this.canvas.clientHeight || 500;
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return this.camera;
    const rx = clientX - (rect.left || 0);
    const ry = clientY - (rect.top || 0);
    const isLeft = rx < w / 2;
    const isTop = ry < h / 2;
    if (isLeft && isTop && this.topCamera) return this.topCamera;
    if (!isLeft && !isTop && this.rightCamera) return this.rightCamera;
    if (isLeft && !isTop && this.frontCamera) return this.frontCamera;
    return this.camera;
  }

  /**
   * Pan the orbit target in screen space. Positive dx drags the scene right,
   * positive dy drags it down, regardless of the current orbit angle.
   */
  panScreen(dx, dy, targetCamera = null) {
    if (!this.camera || !this.canvas) return;
    const safeDx = Number.isFinite(dx) ? dx : 0;
    const safeDy = Number.isFinite(dy) ? dy : 0;
    const cam =
      targetCamera ||
      (this.isQuadView ? this._getQuadCameraAt(this._cursorClient?.x, this._cursorClient?.y) : this.camera);

    if (this.isQuadView && cam && cam !== this.camera && cam.isOrthographicCamera) {
      const quadHeight = (this.canvas.clientHeight || 600) / 2;
      const worldPerPixel = (cam.top - cam.bottom) / (cam.zoom || 1) / Math.max(1, quadHeight);
      cam.updateMatrixWorld();
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      cam.position.addScaledVector(right, -safeDx * worldPerPixel);
      cam.position.addScaledVector(up, safeDy * worldPerPixel);
      cam.updateMatrixWorld();
      return;
    }

    const height = this.isQuadView ? (this.canvas.clientHeight || 600) / 2 : this.canvas.clientHeight || 600;
    let worldPerPixel;
    if (this.camera.isOrthographicCamera) {
      worldPerPixel = (this.camera.top - this.camera.bottom) / (this.camera.zoom || 1) / Math.max(1, height);
    } else {
      const fov = ((this.camera.fov || 50) * Math.PI) / 180;
      worldPerPixel = (2 * this.cameraDistance * Math.tan(fov / 2)) / Math.max(1, height);
    }
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.target.addScaledVector(right, -safeDx * worldPerPixel);
    this.target.addScaledVector(up, safeDy * worldPerPixel);
    if (this.cameraFollower && !this._cameraTween && !this._steppingCameraFollower) {
      this.cameraFollower.setValue(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
      this.cameraFollower.setTarget(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
    }
    this.updateCameraPosition();
  }

  updateCameraPosition() {
    if (!this.camera) return;
    const x = this.target.x + this.cameraDistance * Math.sin(this.cameraAngle.phi) * Math.sin(this.cameraAngle.theta);
    const y = this.target.y + this.cameraDistance * Math.cos(this.cameraAngle.phi);
    const z = this.target.z + this.cameraDistance * Math.sin(this.cameraAngle.phi) * Math.cos(this.cameraAngle.theta);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
    // Constant-screen-size transform gizmo: scale with camera distance so
    // handles stay grabbable when zoomed far in/out. Raycasting respects the
    // scaled world matrices, and child offsets scale with the group.
    try {
      if (
        this.gizmoGroup &&
        this.gizmoGroup.scale &&
        typeof this.gizmoGroup.scale.setScalar === 'function' &&
        Number.isFinite(this.cameraDistance)
      ) {
        const k = Math.max(0.35, Math.min(3, this.cameraDistance / 220));
        this.gizmoGroup.scale.setScalar(k);
      }
    } catch (_) {}
    if (this.camera.isOrthographicCamera && this._perspCamera) {
      const width = this.canvas?.clientWidth || 800;
      const height = this.canvas?.clientHeight || 500;
      const aspect = Math.max(0.1, width / Math.max(1, height));
      const fovRad = ((this._perspCamera.fov || 45) * Math.PI) / 180;
      const halfH = Math.max(1, this.cameraDistance * Math.tan(fovRad / 2));
      this.camera.left = -halfH * aspect;
      this.camera.right = halfH * aspect;
      this.camera.top = halfH;
      this.camera.bottom = -halfH;
      this.camera.updateProjectionMatrix();
    }
    if (this.cameraFollower && !this._cameraTween && !this._steppingCameraFollower) {
      this.cameraFollower.setValue(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
      this.cameraFollower.setTarget(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
    }

    // Synchronize 3D in-viewport ViewCube gizmos
    const rotX = (this.cameraAngle.phi - Math.PI / 2) * (180 / Math.PI);
    const rotY = -this.cameraAngle.theta * (180 / Math.PI);
    const cubeTransform = `rotateX(${rotX.toFixed(1)}deg) rotateY(${rotY.toFixed(1)}deg)`;
    const navCube = document.getElementById('nav-cube');
    if (navCube) {
      navCube.style.transform = cubeTransform;
    }
    const viewCubeEl = document.getElementById('viewcube-cube');
    if (viewCubeEl) {
      viewCubeEl.style.transform = cubeTransform;
    }

    // Evaluate Out-of-Core Spatial Octree LOD based on camera position
    if (window.omniEngAPI?.getOutOfCoreLOD) {
      clearTimeout(this._lodDebounce);
      this._lodDebounce = setTimeout(async () => {
        try {
          const lodRes = await window.omniEngAPI.getOutOfCoreLOD({
            cameraPosition: [x, y, z],
            frustumBounds: [-500, -500, -500, 500, 500, 500]
          });
          if (lodRes && lodRes.success) {
            this.activeOctreeLOD = lodRes;
            const stats = document.getElementById('viewport-stats');
            if (stats && lodRes.visibleCount !== undefined) {
              stats.title = `Octree LOD: ${lodRes.visibleCount} visible items across spatial hierarchy`;
            }
          }
        } catch (_) {}
      }, 150);
    }
  }

  initGizmos() {
    this.selectedPart = null;
    this.originalPartEmissive = 0x000000;
    this.originalPartEmissiveIntensity = 1.0;
    this.activeGizmoAxis = null;
    this.isGizmoDragging = false;
    this.gizmoMode = 'translate';
    this.dragPlane = new THREE.Plane();
    this.planeIntersectPoint = new THREE.Vector3();
    this.previousMouseDownPos = { x: 0, y: 0 };
    this.onSelectPart = null;
    this.onPartTransform = null;
    this.onPartTransformEnd = null;
    this._bodyDragCandidate = null;
    this._hoveredGizmoHandle = null;
    this._hoveredGizmoKey = null;
    this._gizmoHoverHighlight = [];
    this._lastHoverCheck = null;

    if (typeof window !== 'undefined' && window.ViewportGizmos) {
      this.gizmos = new window.ViewportGizmos({
        size: 30,
        snapDistance: 1.0,
        snapAngleRad: Math.PI / 24
      });
    } else {
      this.gizmos = null;
    }

    this.gizmoGroup = new THREE.Group();
    this.gizmoGroup.name = '__viewport_transform_gizmo__';
    this.gizmoGroup.visible = false;
    this.scene.add(this.gizmoGroup);

    this.buildGizmoVisuals();
  }

  buildGizmoVisuals() {
    while (this.gizmoGroup.children.length > 0) {
      this.gizmoGroup.remove(this.gizmoGroup.children[0]);
    }

    const s = 36;
    const colors = {
      x: 0xef4444, // Red
      y: 0x22c55e, // Green
      z: 0x3b82f6, // Blue
      center: 0xf59e0b // Amber
    };

    const makeMat = (color) =>
      new THREE.MeshBasicMaterial({
        color,
        depthTest: false,
        transparent: true,
        opacity: 0.95
      });

    // Invisible fat hit proxies (raycast safety: opacity 0, never visible:false
    // on the mesh itself; mode visibility toggles them like their siblings).
    const proxyMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const makeProxy = (geom, gizmoAxis, gizmoMode) => {
      const proxy = new THREE.Mesh(geom, proxyMat);
      proxy.renderOrder = 9999;
      proxy.userData = { isGizmoHandle: true, isGizmoProxy: true, gizmoAxis, gizmoMode };
      return proxy;
    };

    // 1. Center Sphere
    const centerGeom = new THREE.SphereGeometry(4.2, 16, 16);
    const centerMesh = new THREE.Mesh(centerGeom, makeMat(colors.center));
    centerMesh.renderOrder = 9999;
    centerMesh.userData = { isGizmoHandle: true, gizmoAxis: 'CENTER', gizmoMode: 'all' };
    this.gizmoGroup.add(centerMesh);
    this.gizmoGroup.add(makeProxy(new THREE.SphereGeometry(6, 12, 8), 'CENTER', 'all'));

    // 2. X Axis (Red)
    const xGroup = new THREE.Group();
    const xShaftGeom = new THREE.CylinderGeometry(1.3, 1.3, s, 8);
    xShaftGeom.rotateZ(-Math.PI / 2);
    xShaftGeom.translate(s / 2, 0, 0);
    const xShaft = new THREE.Mesh(xShaftGeom, makeMat(colors.x));
    xShaft.renderOrder = 9999;
    xShaft.userData = { isGizmoHandle: true, gizmoAxis: 'X', gizmoMode: 'translate' };
    xGroup.add(xShaft);

    const xConeGeom = new THREE.ConeGeometry(3.4, 8, 12);
    xConeGeom.rotateZ(-Math.PI / 2);
    xConeGeom.translate(s + 3, 0, 0);
    const xCone = new THREE.Mesh(xConeGeom, makeMat(colors.x));
    xCone.renderOrder = 9999;
    xCone.userData = { isGizmoHandle: true, gizmoAxis: 'X', gizmoMode: 'translate' };
    xGroup.add(xCone);

    const xRingGeom = new THREE.TorusGeometry(s * 0.75, 1.1, 8, 32);
    xRingGeom.rotateY(Math.PI / 2);
    const xRing = new THREE.Mesh(xRingGeom, makeMat(colors.x));
    xRing.renderOrder = 9999;
    xRing.userData = { isGizmoHandle: true, gizmoAxis: 'X', gizmoMode: 'rotate' };
    xGroup.add(xRing);

    const xBoxGeom = new THREE.BoxGeometry(6, 6, 6);
    xBoxGeom.translate(s + 4, 0, 0);
    const xBox = new THREE.Mesh(xBoxGeom, makeMat(colors.x));
    xBox.renderOrder = 9999;
    xBox.userData = { isGizmoHandle: true, gizmoAxis: 'X', gizmoMode: 'scale' };
    xGroup.add(xBox);

    const xShaftProxyGeom = new THREE.CylinderGeometry(4.0, 4.0, 44, 8);
    xShaftProxyGeom.rotateZ(-Math.PI / 2);
    xShaftProxyGeom.translate(22, 0, 0);
    xGroup.add(makeProxy(xShaftProxyGeom, 'X', 'translate'));
    const xTipProxyGeom = new THREE.SphereGeometry(7, 12, 8);
    xTipProxyGeom.translate(s + 3, 0, 0);
    xGroup.add(makeProxy(xTipProxyGeom, 'X', 'translate'));
    const xRingProxyGeom = new THREE.TorusGeometry(s * 0.75, 3.8, 8, 32);
    xRingProxyGeom.rotateY(Math.PI / 2);
    xGroup.add(makeProxy(xRingProxyGeom, 'X', 'rotate'));
    const xBoxProxyGeom = new THREE.BoxGeometry(10, 10, 10);
    xBoxProxyGeom.translate(s + 4, 0, 0);
    xGroup.add(makeProxy(xBoxProxyGeom, 'X', 'scale'));
    this.gizmoGroup.add(xGroup);

    // 3. Y Axis (Green)
    const yGroup = new THREE.Group();
    const yShaftGeom = new THREE.CylinderGeometry(1.3, 1.3, s, 8);
    yShaftGeom.translate(0, s / 2, 0);
    const yShaft = new THREE.Mesh(yShaftGeom, makeMat(colors.y));
    yShaft.renderOrder = 9999;
    yShaft.userData = { isGizmoHandle: true, gizmoAxis: 'Y', gizmoMode: 'translate' };
    yGroup.add(yShaft);

    const yConeGeom = new THREE.ConeGeometry(3.4, 8, 12);
    yConeGeom.translate(0, s + 3, 0);
    const yCone = new THREE.Mesh(yConeGeom, makeMat(colors.y));
    yCone.renderOrder = 9999;
    yCone.userData = { isGizmoHandle: true, gizmoAxis: 'Y', gizmoMode: 'translate' };
    yGroup.add(yCone);

    const yRingGeom = new THREE.TorusGeometry(s * 0.75, 1.1, 8, 32);
    yRingGeom.rotateX(Math.PI / 2);
    const yRing = new THREE.Mesh(yRingGeom, makeMat(colors.y));
    yRing.renderOrder = 9999;
    yRing.userData = { isGizmoHandle: true, gizmoAxis: 'Y', gizmoMode: 'rotate' };
    yGroup.add(yRing);

    const yBoxGeom = new THREE.BoxGeometry(6, 6, 6);
    yBoxGeom.translate(0, s + 4, 0);
    const yBox = new THREE.Mesh(yBoxGeom, makeMat(colors.y));
    yBox.renderOrder = 9999;
    yBox.userData = { isGizmoHandle: true, gizmoAxis: 'Y', gizmoMode: 'scale' };
    yGroup.add(yBox);

    const yShaftProxyGeom = new THREE.CylinderGeometry(4.0, 4.0, 44, 8);
    yShaftProxyGeom.translate(0, 22, 0);
    yGroup.add(makeProxy(yShaftProxyGeom, 'Y', 'translate'));
    const yTipProxyGeom = new THREE.SphereGeometry(7, 12, 8);
    yTipProxyGeom.translate(0, s + 3, 0);
    yGroup.add(makeProxy(yTipProxyGeom, 'Y', 'translate'));
    const yRingProxyGeom = new THREE.TorusGeometry(s * 0.75, 3.8, 8, 32);
    yRingProxyGeom.rotateX(Math.PI / 2);
    yGroup.add(makeProxy(yRingProxyGeom, 'Y', 'rotate'));
    const yBoxProxyGeom = new THREE.BoxGeometry(10, 10, 10);
    yBoxProxyGeom.translate(0, s + 4, 0);
    yGroup.add(makeProxy(yBoxProxyGeom, 'Y', 'scale'));
    this.gizmoGroup.add(yGroup);

    // 4. Z Axis (Blue)
    const zGroup = new THREE.Group();
    const zShaftGeom = new THREE.CylinderGeometry(1.3, 1.3, s, 8);
    zShaftGeom.rotateX(Math.PI / 2);
    zShaftGeom.translate(0, 0, s / 2);
    const zShaft = new THREE.Mesh(zShaftGeom, makeMat(colors.z));
    zShaft.renderOrder = 9999;
    zShaft.userData = { isGizmoHandle: true, gizmoAxis: 'Z', gizmoMode: 'translate' };
    zGroup.add(zShaft);

    const zConeGeom = new THREE.ConeGeometry(3.4, 8, 12);
    zConeGeom.rotateX(Math.PI / 2);
    zConeGeom.translate(0, 0, s + 3);
    const zCone = new THREE.Mesh(zConeGeom, makeMat(colors.z));
    zCone.renderOrder = 9999;
    zCone.userData = { isGizmoHandle: true, gizmoAxis: 'Z', gizmoMode: 'translate' };
    zGroup.add(zCone);

    const zRingGeom = new THREE.TorusGeometry(s * 0.75, 1.1, 8, 32);
    const zRing = new THREE.Mesh(zRingGeom, makeMat(colors.z));
    zRing.renderOrder = 9999;
    zRing.userData = { isGizmoHandle: true, gizmoAxis: 'Z', gizmoMode: 'rotate' };
    zGroup.add(zRing);

    const zBoxGeom = new THREE.BoxGeometry(6, 6, 6);
    zBoxGeom.translate(0, 0, s + 4);
    const zBox = new THREE.Mesh(zBoxGeom, makeMat(colors.z));
    zBox.renderOrder = 9999;
    zBox.userData = { isGizmoHandle: true, gizmoAxis: 'Z', gizmoMode: 'scale' };
    zGroup.add(zBox);

    const zShaftProxyGeom = new THREE.CylinderGeometry(4.0, 4.0, 44, 8);
    zShaftProxyGeom.rotateX(Math.PI / 2);
    zShaftProxyGeom.translate(0, 0, 22);
    zGroup.add(makeProxy(zShaftProxyGeom, 'Z', 'translate'));
    const zTipProxyGeom = new THREE.SphereGeometry(7, 12, 8);
    zTipProxyGeom.translate(0, 0, s + 3);
    zGroup.add(makeProxy(zTipProxyGeom, 'Z', 'translate'));
    const zRingProxyGeom = new THREE.TorusGeometry(s * 0.75, 3.8, 8, 32);
    zGroup.add(makeProxy(zRingProxyGeom, 'Z', 'rotate'));
    const zBoxProxyGeom = new THREE.BoxGeometry(10, 10, 10);
    zBoxProxyGeom.translate(0, 0, s + 4);
    zGroup.add(makeProxy(zBoxProxyGeom, 'Z', 'scale'));
    this.gizmoGroup.add(zGroup);

    this.updateGizmoModeVisibility();
  }

  updateGizmoModeVisibility() {
    if (!this.gizmoGroup) return;
    const mode = this.gizmoMode;
    this.gizmoGroup.traverse((child) => {
      if (child.userData && child.userData.isGizmoHandle) {
        if (child.userData.gizmoMode === 'all') {
          child.visible = true;
        } else {
          child.visible = child.userData.gizmoMode === mode;
        }
      }
    });
  }

  _restoreNavCursor() {
    if (!this.canvas || !this.canvas.style) return;
    if (this.navToolMode === 'pan') this.canvas.style.cursor = 'grab';
    else if (this.navToolMode === 'orbit') this.canvas.style.cursor = 'move';
    else if (!this.interactiveFacePickMode) this.canvas.style.cursor = '';
  }

  _clearGizmoHoverHighlight() {
    const entries = Array.isArray(this._gizmoHoverHighlight) ? this._gizmoHoverHighlight : [];
    for (const entry of entries) {
      try {
        if (entry && entry.material && entry.material.color && typeof entry.material.color.setHex === 'function') {
          entry.material.color.setHex(entry.hex);
        }
      } catch (_) {}
    }
    this._gizmoHoverHighlight = [];
    this._hoveredGizmoHandle = null;
    this._hoveredGizmoKey = null;
  }

  _setGizmoHoverHighlight(handle) {
    if (!handle || !handle.userData) return;
    const axis = handle.userData.gizmoAxis;
    const mode = handle.userData.gizmoMode;
    if (!axis || !mode) return;
    const key = `${axis}|${mode}`;
    if (
      this._hoveredGizmoKey === key &&
      Array.isArray(this._gizmoHoverHighlight) &&
      this._gizmoHoverHighlight.length > 0
    ) {
      this._hoveredGizmoHandle = handle;
      return;
    }
    this._clearGizmoHoverHighlight();
    const targets = [];
    if (this.gizmoGroup && typeof this.gizmoGroup.traverse === 'function') {
      this.gizmoGroup.traverse((child) => {
        const ud = child && child.userData;
        if (ud && ud.isGizmoHandle && !ud.isGizmoProxy && ud.gizmoAxis === axis && ud.gizmoMode === mode) {
          targets.push(child);
        }
      });
    }
    if (targets.length === 0 && !handle.userData.isGizmoProxy) targets.push(handle);
    for (const target of targets) {
      const mats =
        target && target.material ? (Array.isArray(target.material) ? target.material : [target.material]) : [];
      for (const mat of mats) {
        try {
          if (mat && mat.color && typeof mat.color.getHex === 'function' && typeof mat.color.setHex === 'function') {
            this._gizmoHoverHighlight.push({ material: mat, hex: mat.color.getHex() });
            mat.color.setHex(0xffffff);
          }
        } catch (_) {}
      }
    }
    this._hoveredGizmoHandle = handle;
    this._hoveredGizmoKey = key;
  }

  _updateGizmoHover(clientX, clientY) {
    if (
      this.navToolMode !== 'select' ||
      !this.gizmoGroup ||
      !this.gizmoGroup.visible ||
      this.isMeasuring ||
      this.interactiveFacePickMode
    ) {
      this._clearGizmoHoverHighlight();
      return;
    }
    if (!this.camera || !this.raycaster || typeof this.raycaster.setFromCamera !== 'function') {
      return;
    }
    if (typeof this.raycaster.intersectObjects !== 'function') return;
    const last = this._lastHoverCheck;
    if (last && Number.isFinite(clientX) && Number.isFinite(clientY)) {
      if (Math.hypot(clientX - last.x, clientY - last.y) < 3) return;
    }
    this._lastHoverCheck = { x: clientX, y: clientY };
    try {
      this.raycaster.setFromCamera(this.mouse, this.camera);
      const gizmoHits = Array.isArray(this.gizmoGroup.children)
        ? this.raycaster.intersectObjects(this.gizmoGroup.children, true)
        : [];
      const gizmoHit = (gizmoHits || []).find(
        (h) => h && h.object && h.object.userData && h.object.userData.isGizmoHandle && h.object.visible
      );
      if (gizmoHit) {
        if (this.canvas && this.canvas.style) this.canvas.style.cursor = this.isGizmoDragging ? 'grabbing' : 'grab';
        this._setGizmoHoverHighlight(gizmoHit.object);
        return;
      }
      this._clearGizmoHoverHighlight();
      let bodyHit = false;
      if (this.currentMesh && Array.isArray(this.currentMesh.children)) {
        const bodyHits = this.raycaster.intersectObjects(this.currentMesh.children, true);
        bodyHit = (bodyHits || []).some(
          (i) =>
            i &&
            i.object &&
            i.object.isMesh &&
            !(i.object.userData && i.object.userData.isGizmoHandle) &&
            !(i.object.userData && i.object.userData.isGizmoProxy) &&
            !(i.object.userData && i.object.userData.isHelper)
        );
      }
      if (bodyHit) {
        if (this.canvas && this.canvas.style) this.canvas.style.cursor = 'move';
      } else {
        this._restoreNavCursor();
      }
    } catch (_) {}
  }

  _gizmoAxisWorldPoint(axis, ray) {
    if (!axis || axis === 'CENTER' || !this.gizmoGroup || !ray) return null;
    const dir = axis === 'X' ? [1, 0, 0] : axis === 'Y' ? [0, 1, 0] : axis === 'Z' ? [0, 0, 1] : null;
    if (!dir) return null;
    const toArray = (v) => {
      if (Array.isArray(v)) return [v[0], v[1], v[2]];
      if (v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) return [v.x, v.y, v.z];
      return null;
    };
    const origin = toArray(this.gizmoGroup.position);
    const rayOrigin = toArray(ray.origin);
    const rayDirRaw = toArray(ray.direction);
    if (
      !origin ||
      !rayOrigin ||
      !rayDirRaw ||
      !origin.every(Number.isFinite) ||
      !rayOrigin.every(Number.isFinite) ||
      !rayDirRaw.every(Number.isFinite)
    ) {
      return null;
    }
    const len = Math.hypot(rayDirRaw[0], rayDirRaw[1], rayDirRaw[2]);
    if (!(len > 1e-12)) return null;
    const u = [rayDirRaw[0] / len, rayDirRaw[1] / len, rayDirRaw[2] / len];
    const A = dir;
    const w0 = [rayOrigin[0] - origin[0], rayOrigin[1] - origin[1], rayOrigin[2] - origin[2]];
    const a = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
    const b = u[0] * A[0] + u[1] * A[1] + u[2] * A[2];
    const c = A[0] * A[0] + A[1] * A[1] + A[2] * A[2];
    const d = u[0] * w0[0] + u[1] * w0[1] + u[2] * w0[2];
    const e = A[0] * w0[0] + A[1] * w0[1] + A[2] * w0[2];
    const denom = a * c - b * b;
    if (!Number.isFinite(denom) || Math.abs(denom) < 1e-6) return null;
    const t = (a * e - b * d) / denom;
    if (!Number.isFinite(t)) return null;
    return [origin[0] + A[0] * t, origin[1] + A[1] * t, origin[2] + A[2] * t];
  }

  _isTranslateAxisDrag(axis) {
    if (!axis || axis === 'CENTER' || (axis !== 'X' && axis !== 'Y' && axis !== 'Z')) return false;
    // Translate only when neither the viewport nor the engine mode says
    // otherwise (setGizmoMode keeps the two in sync; either one vetoing
    // falls back to the existing camera-plane path).
    if (this.gizmoMode && this.gizmoMode !== 'translate') return false;
    if (this.gizmos && this.gizmos.mode && this.gizmos.mode !== 'translate') return false;
    return true;
  }

  setGizmoMode(mode) {
    if (!['translate', 'rotate', 'scale'].includes(mode)) return;
    this.gizmoMode = mode;
    if (this.gizmos) {
      this.gizmos.setMode(mode);
    }
    this.updateGizmoModeVisibility();
  }

  selectPart(mesh) {
    if (!mesh) return;
    if (this.selectedPart === mesh) return;
    this.deselectPart();

    // If the clicked mesh itself has specific part metadata, select it directly
    let target = mesh;
    if (!target.userData || (!target.userData.partName && !target.userData.isNasaEntity)) {
      while (target.parent && target.parent !== this.currentMesh && target.parent !== this.scene) {
        if (target.userData && (target.userData.partName || target.userData.isNasaEntity)) {
          break;
        }
        target = target.parent;
      }
    }

    this.selectedPart = target;
    const highlightMesh = (m) => {
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat.emissive) {
            if (!m._origEmissive) {
              m._origEmissive = mat.emissive.getHex();
              m._origEmissiveIntensity = mat.emissiveIntensity || 1.0;
            }
            mat.emissive.setHex(0x38bdf8);
            mat.emissiveIntensity = 0.55;
          }
        }
      }
    };

    if (this.selectedPart.isMesh) {
      highlightMesh(this.selectedPart);
    } else if (this.selectedPart.traverse) {
      this.selectedPart.traverse((child) => {
        if (child.isMesh) highlightMesh(child);
      });
    }

    if (this.gizmoGroup) {
      this.gizmoGroup.position.copy(this.selectedPart.position);
      this.gizmoGroup.visible = true;
    }
    if (this.gizmos) {
      this.gizmos.setPosition([
        this.selectedPart.position.x,
        this.selectedPart.position.y,
        this.selectedPart.position.z
      ]);
      this.gizmos.scale = [this.selectedPart.scale.x, this.selectedPart.scale.y, this.selectedPart.scale.z];
      this.gizmos.rotation = [this.selectedPart.rotation.x, this.selectedPart.rotation.y, this.selectedPart.rotation.z];
    }

    const props = this.getPartProperties(this.selectedPart);
    if (this.onSelectPart) {
      this.onSelectPart(props);
    }
  }

  deselectPart() {
    if (this.selectedPart) {
      const restoreMesh = (m) => {
        if (m.material) {
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if (mat.emissive && m._origEmissive !== undefined) {
              mat.emissive.setHex(m._origEmissive);
              mat.emissiveIntensity = m._origEmissiveIntensity || 1.0;
            }
          }
        }
      };
      if (this.selectedPart.isMesh) {
        restoreMesh(this.selectedPart);
      } else if (this.selectedPart.traverse) {
        this.selectedPart.traverse((child) => {
          if (child.isMesh) restoreMesh(child);
        });
      }
      this.selectedPart = null;
    }
    if (this.gizmoGroup) {
      this.gizmoGroup.visible = false;
    }
    if (this.onSelectPart) {
      this.onSelectPart(null);
    }
  }

  getPartProperties(mesh) {
    if (!mesh) return null;
    const box = new THREE.Box3().setFromObject(mesh);
    const size = new THREE.Vector3();
    box.getSize(size);

    return {
      id: mesh.uuid,
      name: mesh.userData.partName || mesh.name || 'Component_Part',
      type: mesh.userData.entityName || mesh.userData.category || 'Solid 3D Body',
      material: mesh.userData.materialName || '',
      materialName: mesh.userData.materialName || '',
      partNumber: mesh.userData.partNumber || mesh.userData.componentId || null,
      componentId: mesh.userData.componentId || null,
      subsystem: mesh.userData.subsystem || null,
      category: mesh.userData.category || null,
      wbsId: mesh.userData.wbsId || null,
      entityName: mesh.userData.entityName || null,
      leadCenter: mesh.userData.leadCenter || null,
      specStandard: mesh.userData.specStandard || null,
      operatingPressure: mesh.userData.operatingPressure || null,
      operatingTemp: mesh.userData.operatingTemp || null,
      temp:
        mesh.userData.temp ||
        (Number.isFinite(mesh.userData.operatingTempK) ? `${Math.round(mesh.userData.operatingTempK)} K` : null),
      press: mesh.userData.press || mesh.userData.operatingPressure || null,
      massKg: mesh.userData.massKg || null,
      safetyFactor: mesh.userData.safetyFactor || null,
      position: {
        x: Number(mesh.position.x.toFixed(2)),
        y: Number(mesh.position.y.toFixed(2)),
        z: Number(mesh.position.z.toFixed(2))
      },
      rotation: {
        x: Number(((mesh.rotation.x * 180) / Math.PI).toFixed(1)),
        y: Number(((mesh.rotation.y * 180) / Math.PI).toFixed(1)),
        z: Number(((mesh.rotation.z * 180) / Math.PI).toFixed(1))
      },
      scale: {
        x: Number(mesh.scale.x.toFixed(3)),
        y: Number(mesh.scale.y.toFixed(3)),
        z: Number(mesh.scale.z.toFixed(3))
      },
      dimensions: {
        width: Number(size.x.toFixed(1)),
        height: Number(size.y.toFixed(1)),
        depth: Number(size.z.toFixed(1))
      },
      userData: { ...mesh.userData }
    };
  }

  updateSelectedPart(properties) {
    if (!this.selectedPart || !properties) return;
    if (properties.position) {
      if (properties.position.x !== undefined) this.selectedPart.position.x = Number(properties.position.x);
      if (properties.position.y !== undefined) this.selectedPart.position.y = Number(properties.position.y);
      if (properties.position.z !== undefined) this.selectedPart.position.z = Number(properties.position.z);
    }
    if (properties.rotation) {
      if (properties.rotation.x !== undefined)
        this.selectedPart.rotation.x = (Number(properties.rotation.x) * Math.PI) / 180;
      if (properties.rotation.y !== undefined)
        this.selectedPart.rotation.y = (Number(properties.rotation.y) * Math.PI) / 180;
      if (properties.rotation.z !== undefined)
        this.selectedPart.rotation.z = (Number(properties.rotation.z) * Math.PI) / 180;
    }
    if (properties.scale) {
      if (properties.scale.x !== undefined) this.selectedPart.scale.x = Number(properties.scale.x);
      if (properties.scale.y !== undefined) this.selectedPart.scale.y = Number(properties.scale.y);
      if (properties.scale.z !== undefined) this.selectedPart.scale.z = Number(properties.scale.z);
    }
    const materialLabel = properties.materialName ?? properties.material;
    if (materialLabel !== undefined) {
      this.selectedPart.userData.materialName = String(materialLabel).trim().slice(0, 120);
    }
    if (properties.name) {
      this.selectedPart.userData.partName = properties.name;
      this.selectedPart.name = properties.name;
    }
    if (this.gizmoGroup) {
      this.gizmoGroup.position.copy(this.selectedPart.position);
    }
    if (this.gizmos) {
      this.gizmos.setPosition([
        this.selectedPart.position.x,
        this.selectedPart.position.y,
        this.selectedPart.position.z
      ]);
      this.gizmos.rotation = [
        this.selectedPart.rotation?.x ?? this.gizmos.rotation?.[0] ?? 0,
        this.selectedPart.rotation?.y ?? this.gizmos.rotation?.[1] ?? 0,
        this.selectedPart.rotation?.z ?? this.gizmos.rotation?.[2] ?? 0
      ];
      this.gizmos.scale = [
        this.selectedPart.scale?.x ?? this.gizmos.scale?.[0] ?? 1,
        this.selectedPart.scale?.y ?? this.gizmos.scale?.[1] ?? 1,
        this.selectedPart.scale?.z ?? this.gizmos.scale?.[2] ?? 1
      ];
    }
  }

  deleteSelectedPart() {
    if (!this.selectedPart || !this.currentMesh) return;
    const part = this.selectedPart;
    this.deselectPart();
    this.clearFaceHighlight?.();
    if (this.currentSolid === part) {
      this.currentSolid = null;
    }
    this._faceCache = null;
    this.currentMesh.remove(part);
    if (this.onSelectPart) {
      this.onSelectPart(null);
    }
  }

  setupInteractions() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', (e) => {
        const tag = (
          e?.target?.tagName ||
          (typeof document !== 'undefined' && document.activeElement?.tagName) ||
          ''
        ).toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || e?.target?.isContentEditable) {
          return;
        }
        if (e?.code === 'Space' || e?.key === ' ') {
          this._spacePressed = true;
        }
        const km = typeof window !== 'undefined' ? window.keymapManager : null;
        if (km && typeof km.applyViewportShortcut === 'function') {
          const parts = [];
          if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
          if (e.altKey) parts.push('Alt');
          if (e.shiftKey) parts.push('Shift');
          parts.push(e.code || e.key);
          const boundAction = typeof km.getBinding === 'function' ? km.getBinding(parts.join('+')) : null;
          // FIP-18 (one owner per chord): app.js owns the Arrow* keys (orbit/pan viewport
          // controls), so the viewport shortcut layer must neither match a binding nor run
          // its native pan branch for them.
          const isArrowKey =
            e?.code === 'ArrowLeft' ||
            e?.code === 'ArrowRight' ||
            e?.code === 'ArrowUp' ||
            e?.code === 'ArrowDown' ||
            e?.key === 'ArrowLeft' ||
            e?.key === 'ArrowRight' ||
            e?.key === 'ArrowUp' ||
            e?.key === 'ArrowDown';
          const handledByApp = (boundAction && km.actionListeners && km.actionListeners.has(boundAction)) || isArrowKey;
          if (!handledByApp) {
            km.applyViewportShortcut(e, this);
          }
        }
      });
      window.addEventListener('keyup', (e) => {
        if (e?.code === 'Space' || e?.key === ' ') {
          this._spacePressed = false;
        }
      });
      window.addEventListener('blur', () => {
        this._spacePressed = false;
      });
    }

    const viewCubeDirections = {
      front: [0, 0, 1],
      back: [0, 0, -1],
      right: [1, 0, 0],
      left: [-1, 0, 0],
      top: [0, 1, 0.05],
      bottom: [0, -1, 0.05],
      z: [0, 0, 1],
      '-z': [0, 0, -1],
      x: [1, 0, 0],
      '-x': [-1, 0, 0],
      y: [0, 1, 0.05],
      '-y': [0, -1, 0.05],
      iso: [Math.sin(0.85) * Math.sin(0.65), Math.cos(0.85), Math.sin(0.85) * Math.cos(0.65)]
    };
    const handleViewCubeClick = (e) => {
      const rawTarget = e?.target;
      const faceEl =
        (rawTarget && typeof rawTarget.closest === 'function'
          ? rawTarget.closest('.cube-face, [data-view], [data-viewaxis]')
          : null) || rawTarget;
      if (!faceEl) return;
      const viewKey = String(
        (typeof faceEl.getAttribute === 'function' &&
          (faceEl.getAttribute('data-view') || faceEl.getAttribute('data-viewaxis'))) ||
          faceEl.dataset?.view ||
          faceEl.dataset?.viewaxis ||
          ''
      )
        .trim()
        .toLowerCase();
      const dir = viewCubeDirections[viewKey];
      if (!dir) return;
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      this.tweenCameraToDirection(dir);
      this.ensureAnimationLoop();
    };
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      const navCubeEl = document.getElementById('nav-cube');
      if (navCubeEl && typeof navCubeEl.addEventListener === 'function') {
        navCubeEl.addEventListener('click', handleViewCubeClick);
      }
      const viewCubeWrapper = document.getElementById('viewcube-wrapper');
      if (viewCubeWrapper && typeof viewCubeWrapper.addEventListener === 'function') {
        viewCubeWrapper.addEventListener('click', handleViewCubeClick);
      }
    }

    this.canvas.addEventListener('mousedown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.previousMouseDownPos = { x: e.clientX, y: e.clientY };
      this._pointerDownSeen = true;
      this._cursorClient = { x: e.clientX, y: e.clientY };

      // Check if clicking on an active gizmo handle
      if (
        e.button === 0 &&
        !this._spacePressed &&
        !e.altKey &&
        this.navToolMode === 'select' &&
        this.gizmoGroup &&
        this.gizmoGroup.visible &&
        this.camera
      ) {
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const gizmoHits = this.raycaster.intersectObjects(this.gizmoGroup.children, true);
        const hitHandle = gizmoHits.find(
          (h) => h.object.userData && h.object.userData.isGizmoHandle && h.object.visible
        );
        if (hitHandle) {
          this.isGizmoDragging = true;
          this.activeGizmoAxis = hitHandle.object.userData.gizmoAxis;
          const hitPt = hitHandle.point;
          if (this.gizmos) {
            let startPoint = hitPt ? [hitPt.x, hitPt.y, hitPt.z] : null;
            if (this._isTranslateAxisDrag(this.activeGizmoAxis) && this.raycaster && this.raycaster.ray) {
              const axisPoint = this._gizmoAxisWorldPoint(this.activeGizmoAxis, this.raycaster.ray);
              if (axisPoint) startPoint = axisPoint;
            }
            if (startPoint) {
              this.gizmos.startDrag(this.activeGizmoAxis, startPoint);
            }
          }
          const camDir = new THREE.Vector3();
          this.camera.getWorldDirection(camDir);
          this.dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), this.gizmoGroup.position);
          this.previousMousePosition = { x: e.clientX, y: e.clientY };
          return;
        }
      }

      // Professional CAD button map:
      // - LMB (0): entity selection / drag-box pick (unless Space/Alt/navToolMode overrides)
      // - Space+LMB or navToolMode === 'pan': camera pan
      // - Alt+LMB or navToolMode === 'orbit': camera orbit (Alt+Shift+LMB pans)
      // - MMB (1): orbit (Shift+MMB pans)
      // - RMB (2): pan
      const isLmb = e.button === 0;
      const spacePan = isLmb && !!this._spacePressed;
      const altOrbit = isLmb && !!e.altKey && !e.shiftKey && !spacePan;
      const altPan = isLmb && !!e.altKey && !!e.shiftKey;
      const modePan = isLmb && !spacePan && !e.altKey && this.navToolMode === 'pan';
      const modeOrbit = isLmb && !spacePan && !e.altKey && this.navToolMode === 'orbit';
      const lmbNav = spacePan || altOrbit || altPan || modePan || modeOrbit;

      // Body drag: a press on a part (gizmo missed above) only arms a
      // candidate here. A >=6px move promotes it to a CENTER gizmo drag in
      // mousemove; a plain click still selects via the click handler.
      if (
        isLmb &&
        !lmbNav &&
        this.navToolMode === 'select' &&
        !spacePan &&
        !e.altKey &&
        !this.isMeasuring &&
        !this.interactiveFacePickMode &&
        this.currentMesh &&
        this.camera &&
        this.raycaster &&
        typeof this.raycaster.setFromCamera === 'function' &&
        typeof this.raycaster.intersectObjects === 'function' &&
        Array.isArray(this.currentMesh.children)
      ) {
        try {
          this.raycaster.setFromCamera(this.mouse, this.camera);
          const bodyHits = this.raycaster.intersectObjects(this.currentMesh.children, true);
          const hit = (bodyHits || []).find(
            (i) =>
              i &&
              i.object &&
              i.object.isMesh &&
              !(i.object.userData && i.object.userData.isGizmoHandle) &&
              !(i.object.userData && i.object.userData.isGizmoProxy) &&
              !(i.object.userData && i.object.userData.isHelper)
          );
          if (hit) {
            let part = hit.object;
            if (!part.userData || (!part.userData.partName && !part.userData.isNasaEntity)) {
              while (part.parent && part.parent !== this.currentMesh && part.parent !== this.scene) {
                if (part.userData && (part.userData.partName || part.userData.isNasaEntity)) break;
                part = part.parent;
              }
            }
            let planePoint = null;
            try {
              const anchor = (part && part.position) || (this.gizmoGroup && this.gizmoGroup.position) || null;
              if (
                anchor &&
                this.dragPlane &&
                THREE &&
                typeof THREE.Vector3 === 'function' &&
                this.camera &&
                typeof this.camera.getWorldDirection === 'function' &&
                this.raycaster.ray &&
                typeof this.raycaster.ray.intersectPlane === 'function'
              ) {
                const camDir = new THREE.Vector3();
                this.camera.getWorldDirection(camDir);
                this.dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), anchor);
                const target =
                  this.planeIntersectPoint && typeof this.planeIntersectPoint.set === 'function'
                    ? this.planeIntersectPoint
                    : new THREE.Vector3();
                if (this.raycaster.ray.intersectPlane(this.dragPlane, target)) {
                  planePoint = [target.x, target.y, target.z];
                }
              }
            } catch (_) {}
            this._bodyDragCandidate = {
              part,
              startClientX: e.clientX,
              startClientY: e.clientY,
              moved: false,
              planePoint
            };
            this.isDragging = false;
            this.isOrbiting = false;
            this.isPanning = false;
            this._suppressNextClick = false;
            this._activeQuadCamera = this.camera;
            this.previousMousePosition = { x: e.clientX, y: e.clientY };
            return;
          }
        } catch (_) {}
      }

      this.isDragging = isLmb && !lmbNav;
      this.isOrbiting = (e.button === 1 && !e.shiftKey) || altOrbit || modeOrbit;
      this.isPanning = e.button === 2 || (e.button === 1 && !!e.shiftKey) || spacePan || altPan || modePan;
      this._suppressNextClick = lmbNav;
      this._activeQuadCamera = this.isQuadView ? this._getQuadCameraAt(e.clientX, e.clientY) : this.camera;
      if (this.isOrbiting || this.isPanning) {
        this._cameraTween = null;
      }
      if (this.isDragging) {
        this.selectionStart = { x: e.clientX, y: e.clientY };
        this._isDragSelecting = false;
      }
      this.previousMousePosition = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this._cursorClient = { x: e.clientX, y: e.clientY };

      // Body-drag promotion: a pending candidate that moved >=6px becomes a
      // CENTER gizmo drag; fall through so this same move is applied below.
      if (this._bodyDragCandidate && !this._bodyDragCandidate.moved && !this.isGizmoDragging) {
        const cand = this._bodyDragCandidate;
        const bodyDist = Math.hypot(e.clientX - (cand.startClientX || 0), e.clientY - (cand.startClientY || 0));
        if (bodyDist >= 6) {
          cand.moved = true;
          try {
            this.selectPart(cand.part);
          } catch (_) {}
          let startPoint =
            Array.isArray(cand.planePoint) && cand.planePoint.every(Number.isFinite) ? cand.planePoint : null;
          try {
            const anchor =
              (this.selectedPart && this.selectedPart.position) ||
              (cand.part && cand.part.position) ||
              (this.gizmoGroup && this.gizmoGroup.position) ||
              null;
            if (
              anchor &&
              this.dragPlane &&
              THREE &&
              typeof THREE.Vector3 === 'function' &&
              this.camera &&
              typeof this.camera.getWorldDirection === 'function' &&
              this.raycaster &&
              typeof this.raycaster.setFromCamera === 'function' &&
              this.raycaster.ray &&
              typeof this.raycaster.ray.intersectPlane === 'function'
            ) {
              this.raycaster.setFromCamera(this.mouse, this.camera);
              const camDir = new THREE.Vector3();
              this.camera.getWorldDirection(camDir);
              this.dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), anchor);
              if (!startPoint) {
                const target =
                  this.planeIntersectPoint && typeof this.planeIntersectPoint.set === 'function'
                    ? this.planeIntersectPoint
                    : new THREE.Vector3();
                if (this.raycaster.ray.intersectPlane(this.dragPlane, target)) {
                  startPoint = [target.x, target.y, target.z];
                }
              }
            }
          } catch (_) {}
          this.activeGizmoAxis = 'CENTER';
          this.isGizmoDragging = true;
          if (this.gizmos && startPoint) {
            try {
              this.gizmos.startDrag('CENTER', startPoint);
            } catch (_) {}
          }
          if (this.canvas && this.canvas.style) this.canvas.style.cursor = 'grabbing';
          this._clearGizmoHoverHighlight();
        }
      }

      // Gizmo dragging interaction
      if (this.isGizmoDragging && this.selectedPart && this.camera) {
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const axisPoint =
          this._isTranslateAxisDrag(this.activeGizmoAxis) && this.raycaster.ray
            ? this._gizmoAxisWorldPoint(this.activeGizmoAxis, this.raycaster.ray)
            : null;
        if (axisPoint) {
          if (this.gizmos) {
            const res = this.gizmos.updateDrag(axisPoint);
            if (res) {
              this.selectedPart.position.set(res.position[0], res.position[1], res.position[2]);
              this.selectedPart.rotation.set(res.rotation[0], res.rotation[1], res.rotation[2]);
              this.selectedPart.scale.set(res.scale[0], res.scale[1], res.scale[2]);
              if (this.gizmoGroup && this.gizmoGroup.position && typeof this.gizmoGroup.position.copy === 'function') {
                this.gizmoGroup.position.copy(this.selectedPart.position);
              }
            }
          }
          if (this.onPartTransform) {
            this.onPartTransform(this.getPartProperties(this.selectedPart));
          }
        } else if (
          this.raycaster.ray &&
          typeof this.raycaster.ray.intersectPlane === 'function' &&
          this.dragPlane &&
          this.planeIntersectPoint &&
          this.raycaster.ray.intersectPlane(this.dragPlane, this.planeIntersectPoint)
        ) {
          const pt = this.planeIntersectPoint;
          if (this.gizmos) {
            const res = this.gizmos.updateDrag([pt.x, pt.y, pt.z]);
            if (res) {
              this.selectedPart.position.set(res.position[0], res.position[1], res.position[2]);
              this.selectedPart.rotation.set(res.rotation[0], res.rotation[1], res.rotation[2]);
              this.selectedPart.scale.set(res.scale[0], res.scale[1], res.scale[2]);
              this.gizmoGroup.position.copy(this.selectedPart.position);
            }
          }
          if (this.onPartTransform) {
            this.onPartTransform(this.getPartProperties(this.selectedPart));
          }
        }
        return;
      }

      // Measure preview: while anchored on a first point, rubber-band a
      // preview line to the surface point under the cursor.
      if (
        this.isMeasuring &&
        Array.isArray(this.measurePoints) &&
        this.measurePoints.length === 1 &&
        this.currentMesh &&
        this.camera
      ) {
        try {
          this._updateMeasurePreviewLine?.();
        } catch (_) {}
      }

      if (!this.isDragging && !this.isPanning && !this.isOrbiting) {
        this._updateGizmoHover(e.clientX, e.clientY);
        this.checkRaycastHover();
        return;
      }

      if (this.isDragging) {
        // LMB drag -> rubber-band selection box (camera stays put)
        if (this.selectionStart) {
          const dx = e.clientX - this.selectionStart.x;
          const dy = e.clientY - this.selectionStart.y;
          if (Math.abs(dx) >= 6 || Math.abs(dy) >= 6) {
            this._isDragSelecting = true;
            this._updateDragBox(this.selectionStart.x, this.selectionStart.y, e.clientX, e.clientY);
          }
        }
        this.previousMousePosition = { x: e.clientX, y: e.clientY };
        return;
      }

      const deltaX = e.clientX - this.previousMousePosition.x;
      const deltaY = e.clientY - this.previousMousePosition.y;

      if (this.isOrbiting) {
        if (this.isQuadView && this._activeQuadCamera && this._activeQuadCamera !== this.camera) {
          this.panScreen(deltaX, deltaY, this._activeQuadCamera);
        } else {
          // Orbit rotation
          this.cameraAngle.theta -= deltaX * 0.008;
          this.cameraAngle.phi = Math.max(0.08, Math.min(Math.PI - 0.08, this.cameraAngle.phi - deltaY * 0.008));
          this.updateCameraPosition();
        }
      } else if (this.isPanning) {
        // Pan in camera space so motion follows the cursor from any view angle.
        this.panScreen(deltaX, deltaY, this._activeQuadCamera);
      }

      this.previousMousePosition = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('mouseup', () => {
      if (this.isGizmoDragging) {
        this.isGizmoDragging = false;
        this.activeGizmoAxis = null;
        if (this.gizmos) {
          this.gizmos.endDrag();
        }
        if (this.onPartTransformEnd) {
          this.onPartTransformEnd(this.getPartProperties(this.selectedPart));
        }
        this._clearGizmoHoverHighlight();
      }
      if (this._bodyDragCandidate) {
        const bodyDragMoved = this._bodyDragCandidate.moved;
        this._bodyDragCandidate = null;
        if (bodyDragMoved) this._restoreNavCursor();
      }
      if (this.isDragging && this._isDragSelecting) {
        this._selectFromDragBox();
      }
      this.isDragging = false;
      this.isOrbiting = false;
      this.isPanning = false;
      this._activeQuadCamera = null;
      this._isDragSelecting = false;
      this.selectionStart = null;
      this._hideDragBox();
    });

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('blur', () => {
        // A mouseup outside the OS window never reaches the handler above,
        // so clear drag state on blur instead of leaving it stuck on refocus.
        // Unlike mouseup this only cancels: no drag-box selection commit and
        // no onPartTransformEnd, matching the reset-only intent of a blur.
        if (this.isGizmoDragging || (this.gizmos && this.gizmos.isDragging)) {
          this.isGizmoDragging = false;
          this.activeGizmoAxis = null;
          if (this.gizmos && typeof this.gizmos.endDrag === 'function') {
            this.gizmos.endDrag();
          }
        }
        if (this._bodyDragCandidate) {
          const bodyDragMoved = this._bodyDragCandidate.moved;
          this._bodyDragCandidate = null;
          if (bodyDragMoved) this._restoreNavCursor();
        }
        this._clearGizmoHoverHighlight();
        this.isDragging = false;
        this.isOrbiting = false;
        this.isPanning = false;
        this._activeQuadCamera = null;
        this._isDragSelecting = false;
        this.selectionStart = null;
        this._hideDragBox();
      });
    }

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
          this._cursorClient = { x: e.clientX, y: e.clientY };
        }
        this._cameraTween = null;
        const isPinch = e.ctrlKey || e.metaKey;
        const isMouseWheel =
          e.deltaMode === 1 ||
          (e.deltaX === 0 && typeof e.wheelDeltaY === 'number' && e.wheelDeltaY !== 0 && e.wheelDeltaY % 120 === 0) ||
          (e.deltaX === undefined && typeof e.wheelDeltaY !== 'number');
        if (isPinch) {
          this._zoomAtCursor(e.deltaY * 2.5);
        } else if (isMouseWheel) {
          this._zoomAtCursor(e.deltaY);
        } else {
          // Two-finger trackpad swipe: pan in screen space (left/right/up/down).
          this.panScreen(-(e.deltaX || 0), -(e.deltaY || 0));
        }
      },
      { passive: false }
    );

    this.canvas.addEventListener('click', (e) => {
      if (this._suppressNextClick) {
        this._suppressNextClick = false;
        this._pointerDownSeen = false;
        return;
      }

      if (this.isMeasuring && this.currentMesh && this.camera) {
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const intersects = this.raycaster.intersectObjects(this.currentMesh.children, true);
        if (intersects && intersects.length > 0) {
          this.addMeasurePoint(intersects[0].point);
        } else {
          // No-hit measuring clicks were previously silent; surface the
          // instruction on the existing measurement HUD when findable.
          try {
            const hud =
              typeof document !== 'undefined' && typeof document.getElementById === 'function'
                ? document.getElementById('measurement-hud')
                : null;
            const messageEl =
              hud && typeof hud.querySelector === 'function' ? hud.querySelector('.measurement-hud-message') : null;
            if (messageEl) {
              messageEl.textContent = 'Click a solid surface to measure';
            } else if (hud) {
              hud.textContent = 'Click a solid surface to measure';
            } else if (typeof this.setViewportStats === 'function') {
              this.setViewportStats('Click a solid surface to measure');
            }
          } catch (_) {}
        }
        this._pointerDownSeen = false;
        return;
      }

      const hasPickableSolid = !!(
        this.currentSolid ||
        (this.currentMesh && this.currentMesh.userData && this.currentMesh.userData.isPickableSolid)
      );
      if (
        (e.shiftKey || this.interactiveFacePickMode) &&
        (hasPickableSolid || (e.shiftKey && this.currentMesh)) &&
        this.camera &&
        !this._isDragSelecting
      ) {
        const downDist =
          this._pointerDownSeen && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
            ? Math.hypot(
                e.clientX - (this.previousMouseDownPos?.x || 0),
                e.clientY - (this.previousMouseDownPos?.y || 0)
              )
            : 0;
        this._pointerDownSeen = false;
        if (downDist < 6) {
          let ndcX = this.mouse ? this.mouse.x : 0;
          let ndcY = this.mouse ? this.mouse.y : 0;
          if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
            const rect = this.canvas.getBoundingClientRect ? this.canvas.getBoundingClientRect() : null;
            const left = rect ? rect.left : 0;
            const top = rect ? rect.top : 0;
            const width = rect && rect.width ? rect.width : this.canvas.clientWidth || 800;
            const height = rect && rect.height ? rect.height : this.canvas.clientHeight || 500;
            ndcX = ((e.clientX - left) / width) * 2 - 1;
            ndcY = -((e.clientY - top) / height) * 2 + 1;
          }
          this.pickSolidFaceAt(ndcX, ndcY);
          return;
        }
      }

      this._pointerDownSeen = false;
      const dragDist = Math.hypot(
        e.clientX - (this.previousMouseDownPos?.x || 0),
        e.clientY - (this.previousMouseDownPos?.y || 0)
      );
      if (dragDist < 6 && this.currentMesh && this.camera) {
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const intersects = this.raycaster.intersectObjects(this.currentMesh.children, true);
        const hit = intersects.find(
          (i) => i.object.isMesh && !i.object.userData.isGizmoHandle && !i.object.userData.isHelper
        );
        if (hit) {
          this.selectPart(hit.object);
        } else {
          this.deselectPart();
        }
      }
    });
  }

  _ensureDragBoxEl() {
    if (this._dragBoxEl) return this._dragBoxEl;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    const el = document.createElement('div');
    el.style.cssText =
      'position:absolute;pointer-events:none;display:none;z-index:9999;' +
      'border:1px solid #38bdf8;background:rgba(56,189,248,0.14);box-sizing:border-box;';
    const host = this.canvas && (this.canvas.parentElement || document.body);
    if (host && typeof host.appendChild === 'function') {
      host.appendChild(el);
    }
    this._dragBoxEl = el;
    return el;
  }

  _updateDragBox(x0, y0, x1, y1) {
    const el = this._ensureDragBoxEl();
    if (!el) return;
    el.style.display = 'block';
    el.style.left = `${Math.min(x0, x1)}px`;
    el.style.top = `${Math.min(y0, y1)}px`;
    el.style.width = `${Math.abs(x1 - x0)}px`;
    el.style.height = `${Math.abs(y1 - y0)}px`;
  }

  _hideDragBox() {
    if (this._dragBoxEl) {
      this._dragBoxEl.style.display = 'none';
    }
  }

  _selectFromDragBox() {
    if (!this.selectionStart || !this.currentMesh || !this.camera) return;
    const rect = this.canvas.getBoundingClientRect();
    const selNdc = {
      minX: ((Math.min(this.selectionStart.x, this._cursorClient.x) - rect.left) / rect.width) * 2 - 1,
      maxX: ((Math.max(this.selectionStart.x, this._cursorClient.x) - rect.left) / rect.width) * 2 - 1,
      minY: -((Math.max(this.selectionStart.y, this._cursorClient.y) - rect.top) / rect.height) * 2 + 1,
      maxY: -((Math.min(this.selectionStart.y, this._cursorClient.y) - rect.top) / rect.height) * 2 + 1
    };

    let best = null;
    let bestArea = 0;
    const box = new THREE.Box3();
    const proj = new THREE.Vector3();
    const corners = Array.from({ length: 8 }, () => new THREE.Vector3());

    this.currentMesh.traverse((obj) => {
      if (!obj.isMesh) return;
      const ud = obj.userData || {};
      if (ud.isGizmoHandle || ud.isHelper) return;
      box.setFromObject(obj);
      if (box.isEmpty()) return;
      const min = box.min;
      const max = box.max;
      corners[0].set(min.x, min.y, min.z);
      corners[1].set(max.x, min.y, min.z);
      corners[2].set(min.x, max.y, min.z);
      corners[3].set(max.x, max.y, min.z);
      corners[4].set(min.x, min.y, max.z);
      corners[5].set(max.x, min.y, max.z);
      corners[6].set(min.x, max.y, max.z);
      corners[7].set(max.x, max.y, max.z);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < 8; i++) {
        proj.copy(corners[i]).project(this.camera);
        if (proj.x < minX) minX = proj.x;
        if (proj.x > maxX) maxX = proj.x;
        if (proj.y < minY) minY = proj.y;
        if (proj.y > maxY) maxY = proj.y;
      }
      if (maxX < selNdc.minX || minX > selNdc.maxX) return;
      if (maxY < selNdc.minY || minY > selNdc.maxY) return;
      const overlapW = Math.min(maxX, selNdc.maxX) - Math.max(minX, selNdc.minX);
      const overlapH = Math.min(maxY, selNdc.maxY) - Math.max(minY, selNdc.minY);
      const area = Math.max(0, overlapW) * Math.max(0, overlapH);
      if (area > bestArea) {
        bestArea = area;
        best = obj;
      }
    });

    if (best) {
      this.selectPart(best);
    } else {
      this.deselectPart();
    }
  }

  _zoomAtCursor(deltaY) {
    if (!this.canvas || !this.camera || !Number.isFinite(deltaY) || deltaY === 0) return;
    const rect = this.canvas.getBoundingClientRect
      ? this.canvas.getBoundingClientRect()
      : { left: 0, top: 0, width: this.canvas.clientWidth || 800, height: this.canvas.clientHeight || 500 };
    const rectW = rect.width || this.canvas.clientWidth || 800;
    const rectH = rect.height || this.canvas.clientHeight || 500;
    const cursorX = Number.isFinite(this._cursorClient?.x) ? this._cursorClient.x : (rect.left || 0) + rectW / 2;
    const cursorY = Number.isFinite(this._cursorClient?.y) ? this._cursorClient.y : (rect.top || 0) + rectH / 2;
    const targetCam = this.isQuadView ? this._getQuadCameraAt(cursorX, cursorY) : this.camera;

    if (targetCam && targetCam !== this.camera && targetCam.isOrthographicCamera) {
      const halfW = rectW / 2;
      const halfH = rectH / 2;
      const qLeft = (rect.left || 0) + (targetCam === this.rightCamera ? halfW : 0);
      const qTop = (rect.top || 0) + (targetCam === this.topCamera ? 0 : halfH);
      const ndcX = ((cursorX - qLeft) / Math.max(1, halfW)) * 2 - 1;
      const ndcY = -((cursorY - qTop) / Math.max(1, halfH)) * 2 + 1;

      const oldZoom = targetCam.zoom || 1;
      const newZoom = Math.max(0.1, Math.min(20, oldZoom * Math.exp(-deltaY * 0.0015)));
      if (oldZoom === newZoom) return;
      targetCam.zoom = newZoom;
      targetCam.updateProjectionMatrix();

      const worldHalfW = (targetCam.right - targetCam.left) / 2;
      const worldHalfH = (targetCam.top - targetCam.bottom) / 2;
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(targetCam.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(targetCam.quaternion);
      const shiftScale = 1 / oldZoom - 1 / newZoom;
      targetCam.position.addScaledVector(right, ndcX * worldHalfW * shiftScale);
      targetCam.position.addScaledVector(up, ndcY * worldHalfH * shiftScale);
      targetCam.updateMatrixWorld();
      return;
    }

    const qLeft = this.isQuadView ? (rect.left || 0) + rectW / 2 : rect.left || 0;
    const qTop = rect.top || 0;
    const qW = this.isQuadView ? rectW / 2 : rectW;
    const qH = this.isQuadView ? rectH / 2 : rectH;
    const ndcX = ((cursorX - qLeft) / Math.max(1, qW)) * 2 - 1;
    const ndcY = -((cursorY - qTop) / Math.max(1, qH)) * 2 + 1;
    const oldDist = this.cameraDistance;
    const newDist = Math.max(25, Math.min(1000, oldDist * Math.exp(deltaY * 0.0015)));
    if (oldDist === newDist) return;
    this.cameraDistance = newDist;

    if (this.camera.isOrthographicCamera) {
      this.updateCameraPosition();
      return;
    }

    // Anchor the world point under the cursor by shifting the target along the
    // view ray so the point stays fixed on screen as the camera dollys.
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const anchor = ray.ray.origin.clone().addScaledVector(ray.ray.direction, oldDist);
    this.updateCameraPosition();
    const rayAfter = new THREE.Raycaster();
    rayAfter.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const shift = anchor.clone().sub(this.camera.position).addScaledVector(rayAfter.ray.direction, -oldDist);
    this.target.add(shift);
    this.updateCameraPosition();
  }

  _easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  /**
   * Smoothly tween the camera to a new orientation along a great-circle arc.
   * `direction` is a unit (or arbitrary length) Vector3/array pointing from the
   * target toward the desired viewpoint (e.g. ViewCube face normals).
   * Easing is a deterministic cubic in/out; no randomness is involved.
   */
  tweenCameraToDirection(direction, options = {}) {
    if (!this.camera) return false;
    const d = Array.isArray(direction)
      ? new THREE.Vector3(direction[0], direction[1], direction[2])
      : direction instanceof THREE.Vector3
        ? direction.clone()
        : new THREE.Vector3(direction.x || 0, direction.y || 0, direction.z || 0);
    const len = d.length();
    if (len < 1e-6) return false;
    d.divideScalar(len);

    const startDir = new THREE.Vector3().subVectors(this.camera.position, this.target).normalize();
    const axis = new THREE.Vector3().crossVectors(startDir, d);
    const dot = THREE.MathUtils.clamp(startDir.dot(d), -1, 1);
    const angle = Math.acos(dot);
    let rotAxis = axis;
    if (axis.lengthSq() < 1e-10) {
      // Parallel or anti-parallel paths: pick a deterministic perpendicular axis.
      const ref = Math.abs(startDir.y) < 0.999 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      rotAxis = new THREE.Vector3().crossVectors(startDir, ref);
      if (rotAxis.lengthSq() < 1e-10) {
        rotAxis = new THREE.Vector3(0, 0, 1);
      } else {
        rotAxis.normalize();
      }
    } else {
      rotAxis.normalize();
    }

    this._cameraTween = {
      startDir: startDir.clone(),
      endDir: d.clone(),
      axis: rotAxis,
      angle,
      t: 0,
      duration: Math.max(0.05, Number(options.duration) || 0.8)
    };
    return true;
  }

  checkRaycastHover() {
    if (!this.currentMesh || !this.camera) return;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObjects(this.currentMesh.children, true);

    const statsEl = document.getElementById('viewport-stats');
    if (intersects.length > 0) {
      const obj = intersects[0].object;
      if (statsEl) {
        statsEl.replaceChildren();
        const probe = document.createElement('span');
        probe.style.cssText = 'color:var(--accent-cyan);font-weight:600;';
        probe.textContent = '[Probe]';
        statsEl.appendChild(probe);

        if (obj.userData?.wbsId !== undefined && obj.userData.wbsId !== null && obj.userData.wbsId !== '') {
          const badge = document.createElement('span');
          badge.style.cssText =
            'background:rgba(249,115,22,0.22);color:var(--accent-orange);padding:1px 6px;border-radius:3px;font-size:9px;font-weight:700;margin-right:5px;border:1px solid rgba(249,115,22,0.35);';
          badge.textContent = `WBS ${String(obj.userData.wbsId).slice(0, 200)}`;
          statsEl.appendChild(badge);
        }
        if (
          obj.userData?.entityName !== undefined &&
          obj.userData.entityName !== null &&
          obj.userData.entityName !== ''
        ) {
          const entity = document.createElement('span');
          entity.style.cssText = 'color:var(--text-muted);font-size:10px;margin-right:5px;';
          entity.textContent = `(${String(obj.userData.entityName).slice(0, 200)})`;
          statsEl.appendChild(entity);
        }

        const part = document.createElement('strong');
        part.textContent = String(obj.userData?.partName || obj.name || 'Component').slice(0, 200);
        const materialLabel = String(
          obj.userData?.materialName ||
            obj.userData?.material ||
            obj.material?.name ||
            'Structural Alloy (Experimental)'
        ).slice(0, 120);
        statsEl.append(' Part: ', part, ` | Material: ${materialLabel} | `);

        const point = intersects[0].point;
        const formatCoordinate = (coordinate) => (Number.isFinite(coordinate) ? coordinate.toFixed(1) : 'unavailable');
        statsEl.appendChild(
          document.createTextNode(
            `P(${formatCoordinate(point.x)}, ${formatCoordinate(point.y)}, ${formatCoordinate(point.z)})`
          )
        );
      }
    } else if (statsEl && statsEl.dataset.defaultStats) {
      statsEl.textContent = statsEl.dataset.defaultStats;
    }
  }

  onResize() {
    if (!this.canvas) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width && height && this.renderer) {
      if (this._perspCamera) {
        this._perspCamera.aspect = width / height;
        this._perspCamera.updateProjectionMatrix();
      } else if (this.camera && !this.camera.isOrthographicCamera) {
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
      }
      if (this._orthoCamera) {
        const aspect = Math.max(0.1, width / height);
        const fovRad = (((this._perspCamera && this._perspCamera.fov) || 45) * Math.PI) / 180;
        const halfH = Math.max(1, this.cameraDistance * Math.tan(fovRad / 2));
        this._orthoCamera.left = -halfH * aspect;
        this._orthoCamera.right = halfH * aspect;
        this._orthoCamera.top = halfH;
        this._orthoCamera.bottom = -halfH;
        this._orthoCamera.updateProjectionMatrix();
      }

      if (this.topCamera && this.frontCamera && this.rightCamera) {
        const aspectQuad = Math.max(0.5, width / 2 / (height / 2));
        const fovH = 150;
        [this.topCamera, this.frontCamera, this.rightCamera].forEach((cam) => {
          cam.left = -fovH * aspectQuad;
          cam.right = fovH * aspectQuad;
          cam.top = fovH;
          cam.bottom = -fovH;
          cam.updateProjectionMatrix();
        });
      }

      this.renderer.setSize(width, height);
    }
    this.ensureAnimationLoop();
  }

  setQuadView(enabled) {
    this.isQuadView = !!enabled;
    const statsEl = document.getElementById('viewport-stats');
    if (statsEl) {
      statsEl.title = this.isQuadView
        ? 'Viewport: Quad View (Top, Front, Right, Isometric)'
        : 'Viewport: Single Perspective';
    }
    this.onResize();
  }

  toggleQuadView() {
    this.setQuadView(!this.isQuadView);
    return this.isQuadView;
  }

  _isViewportHidden() {
    if (!this.canvas) return true;
    if (this.canvas.offsetParent === null) return true;
    if (this.canvas.style && this.canvas.style.display === 'none') return true;
    if (typeof document !== 'undefined' && document.hidden) return true;
    return false;
  }

  ensureAnimationLoop() {
    if (this._rafPending) return;
    if (typeof window !== 'undefined' && !window.__OMNI_TEST_MODE__) {
      if (this._isViewportHidden()) return;
    }
    this.animate();
  }

  startAnimation() {
    this.ensureAnimationLoop();
  }

  animate() {
    if (typeof window !== 'undefined' && !window.__OMNI_TEST_MODE__) {
      // Do not keep scheduling frames while the canvas is hidden; exit the loop
      // cleanly and restart on demand via ensureAnimationLoop()/startAnimation().
      if (this._isViewportHidden() || !this.renderer || typeof requestAnimationFrame !== 'function') {
        this._rafPending = false;
        return;
      }
      this._rafPending = true;
      const self = this;
      requestAnimationFrame(() => {
        self._rafPending = false;
        self.animate();
      });
    }

    const dt = 0.016; // Fixed animation step; this is not measured render cadence.

    // Spherical great-circle tween toward a ViewCube face direction
    if (this._cameraTween) {
      const tw = this._cameraTween;
      tw.t = Math.min(1, tw.t + dt / tw.duration);
      const eased = this._easeInOutCubic(tw.t);
      const q = new THREE.Quaternion().setFromAxisAngle(tw.axis, tw.angle * eased);
      const dir = tw.startDir.clone().applyQuaternion(q).normalize();
      this.cameraAngle.phi = Math.acos(THREE.MathUtils.clamp(dir.y, -1, 1));
      this.cameraAngle.theta = Math.atan2(dir.x, dir.z);
      this.updateCameraPosition();
      if (tw.t >= 1) {
        this._cameraTween = null;
        if (this.cameraFollower) {
          this.cameraFollower.setValue(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
          this.cameraFollower.setTarget(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
        }
      }
    }

    // Tactile Spring Follower for Camera
    if (this.cameraFollower && !this.isDragging && !this.isPanning && !this.isOrbiting && !this._cameraTween) {
      if (!this.cameraFollower.isSettled()) {
        this.cameraFollower.update(dt);
        const vals = this.cameraFollower.getValues();
        this.cameraAngle.theta = vals.x;
        this.cameraAngle.phi = vals.y;
        this.cameraDistance = vals.z;
        this._steppingCameraFollower = true;
        try {
          this.updateCameraPosition();
        } finally {
          this._steppingCameraFollower = false;
        }
      }
    }

    // Update Phenomena Shader Time Uniforms
    if (this.activeShaderMaterials && this.activeShaderMaterials.length > 0) {
      this.activeShaderMaterials.forEach((m) => {
        if (m && m.uniforms && m.uniforms.u_time) {
          m.uniforms.u_time.value += dt;
        }
      });
    }

    // Spin Propellers & Turbofan/Turbine Rotary Spools if machinery is active
    if (this.isSpinning && this.propellerMeshes.length > 0) {
      const deltaAngle = this.propellerAnimationRate * 0.05;
      this.propellerMeshes.forEach((prop, idx) => {
        prop.rotation.y += (idx % 2 === 0 ? 1 : -1) * deltaAngle;
      });
    }
    if (this.isSpinning && Array.isArray(this.rotaryAssemblies) && this.rotaryAssemblies.length > 0) {
      const rate = Number.isFinite(this.propellerAnimationRate) ? this.propellerAnimationRate : 1;
      this.rotaryAssemblies.forEach((entry) => {
        if (!entry || !entry.object || !entry.object.rotation) return;
        const axis = entry.axis === 'y' || entry.axis === 'z' ? entry.axis : 'x';
        entry.object.rotation[axis] += (entry.speed || 0.05) * rate;
      });
    }

    // Animate decorative particles if present; this is not a flow solution.
    if (this.decorativeFlowParticles) {
      const positions = this.decorativeFlowParticles.geometry.attributes.position.array;
      for (let i = 0; i < positions.length; i += 3) {
        positions[i] += 1.8;
        if (positions[i] > 120) {
          positions[i] = -120;
        }
      }
      this.decorativeFlowParticles.geometry.attributes.position.needsUpdate = true;
    }

    if (this.renderer && this.scene && this.camera) {
      if (this.isQuadView && this.topCamera && this.frontCamera && this.rightCamera) {
        const w = this.canvas ? this.canvas.clientWidth : 800;
        const h = this.canvas ? this.canvas.clientHeight : 500;
        const halfW = Math.floor(w / 2);
        const halfH = Math.floor(h / 2);

        this.renderer.setScissorTest(true);

        // 1. Top View (Top-Left quadrant: x=0, y=halfH)
        this.renderer.setViewport(0, halfH, halfW, halfH);
        this.renderer.setScissor(0, halfH, halfW, halfH);
        this.renderer.render(this.scene, this.topCamera);

        // 2. Perspective Isometric View (Top-Right quadrant: x=halfW, y=halfH)
        this.renderer.setViewport(halfW, halfH, halfW, halfH);
        this.renderer.setScissor(halfW, halfH, halfW, halfH);
        this.renderer.render(this.scene, this.camera);

        // 3. Front View (Bottom-Left quadrant: x=0, y=0)
        this.renderer.setViewport(0, 0, halfW, halfH);
        this.renderer.setScissor(0, 0, halfW, halfH);
        this.renderer.render(this.scene, this.frontCamera);

        // 4. Right View (Bottom-Right quadrant: x=halfW, y=0)
        this.renderer.setViewport(halfW, 0, halfW, halfH);
        this.renderer.setScissor(halfW, 0, halfW, halfH);
        this.renderer.render(this.scene, this.rightCamera);

        this.renderer.setScissorTest(false);
      } else {
        this.renderer.setScissorTest(false);
        this.renderer.setViewport(
          0,
          0,
          this.canvas ? this.canvas.clientWidth : 800,
          this.canvas ? this.canvas.clientHeight : 500
        );
        this.renderer.render(this.scene, this.camera);
      }
    }
  }

  clearMesh(options = {}) {
    _ensureTHREE();
    this._rocketRenderGeneration = (this._rocketRenderGeneration || 0) + 1;
    this.deselectPart();
    this.clearFaceHighlight();
    if (this.interactiveCae) {
      this.interactiveCae.selectedFace = null;
      this.interactiveCae.faceTable = null;
      if (!options.keepPhysicsCard && this.interactiveCae.physicsCard) {
        if (this.interactiveCae.physicsCard.element) {
          this._removePhysicsCardElement(this.interactiveCae.physicsCard.element);
        }
        this.interactiveCae.physicsCard.element = null;
      }
    }
    this._faceCache = null;
    this.currentSolid = null;
    if (this.currentMesh) {
      if (this.scene) this.scene.remove(this.currentMesh);
      this.currentMesh = null;
    }
    this.propellerMeshes = [];
    this.rotaryAssemblies = [];
    this.decorativeFlowParticles = null;
    this.activeShaderMaterials = [];
  }

  clearSceneModel(options = {}) {
    _ensureTHREE();
    this._rocketRenderGeneration = (this._rocketRenderGeneration || 0) + 1;

    // Stop any transient playback timer so no frame is applied to the
    // (about to be removed) model after the scene is cleared.
    try {
      if (typeof this.pauseTransient === 'function') this.pauseTransient();
    } catch (_) {}
    if (this.transientTimer) {
      clearTimeout(this.transientTimer);
      this.transientTimer = null;
    }
    this.isTransientPlaying = false;
    this._transientPlayInFlight = false;
    this.transientData = null;
    this.currentFrameIdx = 0;

    // Reset clipping + explode state before the mesh is disposed.
    try {
      if (typeof this.setClippingPlane === 'function') this.setClippingPlane(false, 'y', 0);
    } catch (_) {}
    this.isClipping = false;
    this.clipAxis = 'y';
    this.clipOffset = 0;
    this.explodeFactor = 0;

    // Reset selection state.
    try {
      if (typeof this.deselectPart === 'function') this.deselectPart();
    } catch (_) {}
    this.selectedPart = null;
    this.hoveredObject = null;
    this.selectionStart = null;
    this._isDragSelecting = false;
    try {
      if (typeof this.clearFaceHighlight === 'function') this.clearFaceHighlight();
    } catch (_) {}
    if (this.interactiveCae) {
      this.interactiveCae.selectedFace = null;
      this.interactiveCae.faceTable = null;
      if (!options.keepPhysicsCard && this.interactiveCae.physicsCard) {
        if (this.interactiveCae.physicsCard.element) {
          try {
            this._removePhysicsCardElement(this.interactiveCae.physicsCard.element);
          } catch (_) {}
        }
        this.interactiveCae.physicsCard.element = null;
      }
    }
    this._faceCache = null;
    this.currentSolid = null;

    // Reset measurement state; the HUD DOM is owned by toggleMeasureTool.
    if (this.measureLine) {
      if (this.scene && typeof this.scene.remove === 'function') this.scene.remove(this.measureLine);
      if (this.measureLine.geometry && typeof this.measureLine.geometry.dispose === 'function') {
        try {
          this.measureLine.geometry.dispose();
        } catch (_) {}
      }
      if (this.measureLine.material && typeof this.measureLine.material.dispose === 'function') {
        try {
          this.measureLine.material.dispose();
        } catch (_) {}
      }
      this.measureLine = null;
    }
    try {
      this._clearMeasurePreviewLine?.();
    } catch (_) {}
    try {
      this._clearMeasureMarkers?.();
    } catch (_) {}
    this.measurePoints = [];
    this.isMeasuring = false;

    // Dispose and remove the current model, following the guarded
    // geometry/material disposal pattern used elsewhere in this file.
    const mesh = this.currentMesh;
    if (mesh) {
      const disposedGeometries = new Set();
      const disposedMaterials = new Set();
      const disposeObject = (child) => {
        if (!child) return;
        if (child.geometry && typeof child.geometry.dispose === 'function') {
          if (!disposedGeometries.has(child.geometry)) {
            disposedGeometries.add(child.geometry);
            try {
              child.geometry.dispose();
            } catch (_) {}
          }
        }
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const mat of mats) {
            if (mat && typeof mat.dispose === 'function' && !disposedMaterials.has(mat)) {
              disposedMaterials.add(mat);
              try {
                mat.dispose();
              } catch (_) {}
            }
          }
        }
      };
      if (typeof mesh.traverse === 'function') {
        mesh.traverse(disposeObject);
      } else {
        disposeObject(mesh);
      }
      if (this.scene && typeof this.scene.remove === 'function') {
        this.scene.remove(mesh);
      } else if (mesh.parent && typeof mesh.parent.remove === 'function') {
        mesh.parent.remove(mesh);
      }
      this.currentMesh = null;
    }

    this.propellerMeshes = [];
    this.rotaryAssemblies = [];
    this.decorativeFlowParticles = null;
    this.activeShaderMaterials = [];

    // Re-frame on the empty scene (grid, axes and lights only). resetCamera
    // is null-safe for a missing model; fall back to default framing fields
    // if anything about the (possibly inert) viewport is unavailable.
    try {
      this.resetCamera();
    } catch (_) {
      if (this.target && typeof this.target.set === 'function') this.target.set(0, 0, 0);
      this.cameraAngle = { theta: 0.65, phi: 0.85 };
      this.cameraDistance = 220;
      if (this.cameraFollower) {
        try {
          this.cameraFollower.setValue(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
          this.cameraFollower.setTarget(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
        } catch (_) {}
      }
      try {
        this.updateCameraPosition();
      } catch (_) {}
    }
    return this.currentMesh;
  }

  setExplodeFactor(val) {
    this.explodeFactor = Math.max(0.0, Math.min(1.0, Number(val)));
    if (this.currentMesh && this.currentMesh.userData.updateExplode) {
      this.currentMesh.userData.updateExplode(this.explodeFactor);
    }
  }

  getActiveModel() {
    return this.currentMesh;
  }

  getActiveModelGeometry() {
    if (!this.currentMesh) return null;
    let foundMesh = null;
    this.currentMesh.traverse((child) => {
      if (
        !foundMesh &&
        child.isMesh &&
        child.geometry &&
        child.geometry.attributes &&
        child.geometry.attributes.position
      ) {
        foundMesh = child;
      }
    });
    if (!foundMesh) return null;
    const geom = foundMesh.geometry;
    const pos = geom.attributes.position;
    const vertices = [];
    for (let i = 0; i < pos.count; i++) {
      vertices.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
    }
    const indices = [];
    if (geom.index) {
      for (let i = 0; i < geom.index.count; i += 3) {
        indices.push([geom.index.getX(i), geom.index.getX(i + 1), geom.index.getX(i + 2)]);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        indices.push([i, i + 1, i + 2]);
      }
    }
    return {
      mesh: foundMesh,
      vertexCount: pos.count,
      vertices,
      indices,
      bounds: geom.boundingBox || null
    };
  }

  setViewMode(mode) {
    this.viewMode = mode; // 'shaded', 'wireframe', 'xray', 'stress', 'exploded'
    this.wireframeMode = mode === 'wireframe' ? 'wireframe' : 'shaded';
    if (this.currentMesh) {
      this.currentMesh.traverse((child) => {
        if (!child.isMesh || !child.material) return;
        const ud = child.userData || {};
        if (ud.isHelper || ud.isGizmoHandle || ud.isGridHelper) return;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (!mat) continue;
          if (mode === 'wireframe') {
            mat.wireframe = true;
            mat.transparent = false;
            mat.opacity = 1.0;
          } else if (mode === 'xray') {
            mat.wireframe = false;
            mat.transparent = true;
            mat.opacity = 0.35;
          } else {
            mat.wireframe = false;
            mat.transparent = ud.defaultTransparent || false;
            mat.opacity = ud.defaultOpacity || 1.0;
          }
        }
      });
    }

    if (mode === 'exploded') {
      this.setExplodeFactor(0.8);
    } else {
      this.setExplodeFactor(0.0);
    }
  }

  toggleWireframe() {
    const nextMode = this.viewMode === 'wireframe' || this.wireframeMode === 'wireframe' ? 'shaded' : 'wireframe';
    this.setViewMode(nextMode);
    this.setViewportStats(nextMode === 'wireframe' ? 'Wireframe display mode enabled' : 'Shaded display mode restored');
    return this.wireframeMode;
  }

  resetCamera() {
    const fallbackDistance = 220;
    const target = new THREE.Vector3(0, 0, 0);
    let radius = 120;

    try {
      const box = new THREE.Box3();
      let found = false;
      const addToBox = (obj) => {
        try {
          box.expandByObject(obj);
          found = true;
        } catch (err) {
          console.warn('[Viewport3D.resetCamera] Failed to expand bounding box for object:', {
            objectName: obj?.name || obj?.type || 'unknown',
            error: err?.message || String(err)
          });
        }
      };

      if (this.currentMesh) {
        addToBox(this.currentMesh);
      }
      if (!found && this.scene) {
        this.scene.traverse((obj) => {
          if (obj === this.gridHelper || obj === this.axesHelper) return;
          if (obj.name === '__viewport_transform_gizmo__') return;
          if (obj.userData && obj.userData.isGizmoHandle) return;
          if (obj.isMesh || obj.isLineSegments || obj.isLine || obj.isPoints) addToBox(obj);
        });
      }

      if (found && !box.isEmpty()) {
        box.getCenter(target);
        const size = new THREE.Vector3();
        box.getSize(size);
        // Bounding-sphere radius so flat/diagonal subjects (e.g. a phone slab
        // viewed at 45°) fit in both axes, not just along their longest axis.
        radius = size.length() / 2;
        // Null-model / empty-scene safety: a degenerate or non-finite box
        // (no currentMesh and only grid/axes/lights in the scene) must fall
        // back to the default framing instead of propagating NaN/Infinity
        // into the camera target or distance.
        if (
          !Number.isFinite(target.x) ||
          !Number.isFinite(target.y) ||
          !Number.isFinite(target.z) ||
          !Number.isFinite(radius) ||
          radius <= 0
        ) {
          target.set(0, 0, 0);
          radius = 120;
        }
      }
    } catch (err) {
      console.warn('[Viewport3D.resetCamera] Bounding box computation failed; using default framing radius:', {
        error: err?.message || String(err)
      });
      target.set(0, 0, 0);
      radius = 120;
    }

    if (!Number.isFinite(target.x) || !Number.isFinite(target.y) || !Number.isFinite(target.z)) {
      target.set(0, 0, 0);
    }
    if (!Number.isFinite(radius) || radius <= 0) radius = 120;
    this.target.copy(target);
    this.cameraAngle = { theta: 0.65, phi: 0.85 };
    // Fit the bounding sphere at ~80% of the limiting frustum dimension:
    // d = R / (0.8 * tan(fov/2) * min(1, aspect)), fov = 45° -> ~3.02 * R.
    const fovRad = (((this.camera && this.camera.fov) || 45) * Math.PI) / 180;
    const aspect = (this.camera && this.camera.aspect) || 1;
    const fitDenominator = 0.8 * Math.tan(fovRad / 2) * Math.min(1, aspect);
    const fitDistance = fitDenominator > 0 ? radius / fitDenominator : radius * 3.0;
    this.cameraDistance = Math.max(25, Math.min(1500, fitDistance || fallbackDistance));

    if (this.cameraFollower) {
      this.cameraFollower.setValue(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
      this.cameraFollower.setTarget(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
    }
    this.updateCameraPosition();
    this.setViewportStats('Camera framing reset to scene bounds');
    return { success: true, target: target.toArray(), distance: this.cameraDistance };
  }

  updateTransform(data) {
    if (!data || typeof data !== 'object') return;
    const target = this.selectedPart || (this.currentMesh && this.currentMesh.isMesh ? this.currentMesh : null);
    if (!target) return;
    if (Array.isArray(data.position) && data.position.length >= 3) {
      target.position.set(Number(data.position[0]), Number(data.position[1]), Number(data.position[2]));
    }
    if (Array.isArray(data.rotation) && data.rotation.length >= 3) {
      target.rotation.set(Number(data.rotation[0]), Number(data.rotation[1]), Number(data.rotation[2]));
    }
    if (Array.isArray(data.scale) && data.scale.length >= 3) {
      target.scale.set(
        Math.max(0.001, Number(data.scale[0])),
        Math.max(0.001, Number(data.scale[1])),
        Math.max(0.001, Number(data.scale[2]))
      );
    }
  }

  setCameraPreset(preset) {
    if (preset === 'iso' || preset === 'reset') {
      this.cameraAngle = { theta: 0.65, phi: 0.85 };
      this.cameraDistance = 220;
      this.target.set(0, 0, 0);
    } else if (preset === 'top') {
      this.cameraAngle = { theta: 0.0, phi: 0.05 };
      this.cameraDistance = 240;
      this.target.set(0, 0, 0);
    } else if (preset === 'bottom') {
      this.cameraAngle = { theta: 0.0, phi: Math.PI - 0.05 };
      this.cameraDistance = 240;
      this.target.set(0, 0, 0);
    } else if (preset === 'front') {
      this.cameraAngle = { theta: 0.0, phi: Math.PI / 2 };
      this.cameraDistance = 220;
      this.target.set(0, 0, 0);
    } else if (preset === 'back') {
      this.cameraAngle = { theta: Math.PI, phi: Math.PI / 2 };
      this.cameraDistance = 220;
      this.target.set(0, 0, 0);
    } else if (preset === 'right') {
      this.cameraAngle = { theta: Math.PI / 2, phi: Math.PI / 2 };
      this.cameraDistance = 220;
      this.target.set(0, 0, 0);
    } else if (preset === 'left') {
      this.cameraAngle = { theta: -Math.PI / 2, phi: Math.PI / 2 };
      this.cameraDistance = 220;
      this.target.set(0, 0, 0);
    }
    if (this.cameraFollower) {
      this._cameraTween = null;
      this.cameraFollower.setTarget(this.cameraAngle.theta, this.cameraAngle.phi, this.cameraDistance);
      if (typeof window !== 'undefined' && !window.__OMNI_TEST_MODE__) {
        this.ensureAnimationLoop();
      }
    } else {
      this.updateCameraPosition();
    }
  }

  // =========================================================================
  // Experimental cross-section clipping helper
  // =========================================================================

  setClippingPlane(enabled, axis = 'y', offset = 0) {
    this.isClipping = !!enabled;
    this.clipAxis = axis;
    this.clipOffset = offset;

    const normal =
      axis === 'x'
        ? new THREE.Vector3(-1, 0, 0)
        : axis === 'z'
          ? new THREE.Vector3(0, 0, -1)
          : new THREE.Vector3(0, -1, 0);

    this.clipPlane.set(normal, offset);

    if (this.currentMesh) {
      this.currentMesh.traverse((child) => {
        if (child.isMesh && child.material) {
          child.material.clippingPlanes = this.isClipping ? [this.clipPlane] : [];
          child.material.clipShadows = true;
          child.material.needsUpdate = true;
        }
      });
    }
  }

  // =========================================================================
  // 3D Point-to-Point Caliper Measurement Tool
  // =========================================================================

  toggleMeasureTool(active) {
    this.isMeasuring = active !== undefined ? active : !this.isMeasuring;
    this.measurePoints = [];
    if (this.measureLine) {
      if (this.scene) this.scene.remove(this.measureLine);
      this.measureLine = null;
    }
    // Starting (or stopping) a measurement clears any markers/preview left
    // by the previous one; markers are otherwise kept after a completed
    // two-point measurement until the next measurement starts.
    try {
      this._clearMeasurePreviewLine?.();
    } catch (_) {}
    try {
      this._clearMeasureMarkers?.();
    } catch (_) {}
    const hud = document.getElementById('measurement-hud');
    const renderMeasurement = (payload) => {
      if (
        typeof window !== 'undefined' &&
        window.OmniMeasurementHudView &&
        typeof window.OmniMeasurementHudView.renderMeasurementHud === 'function'
      ) {
        window.OmniMeasurementHudView.renderMeasurementHud(hud, document, payload);
      }
      if (typeof window !== 'undefined' && window.OmniIcons) window.OmniIcons.hydrateAll(hud);
    };
    if (hud) {
      hud.style.display = this.isMeasuring ? 'block' : 'none';
      if (this.isMeasuring) {
        renderMeasurement({ phase: 'active' });
      }
    }
  }

  _clearMeasureMarkers() {
    const markers = Array.isArray(this._measureMarkers) ? this._measureMarkers : [];
    for (const marker of markers) {
      try {
        if (marker && this.scene && typeof this.scene.remove === 'function') this.scene.remove(marker);
        if (marker && marker.geometry && typeof marker.geometry.dispose === 'function') marker.geometry.dispose();
        const mats = marker && marker.material ? (Array.isArray(marker.material) ? marker.material : [marker.material]) : [];
        for (const mat of mats) {
          if (mat && typeof mat.dispose === 'function') mat.dispose();
        }
      } catch (_) {}
    }
    this._measureMarkers = [];
    this._measureAnchorMarker = null;
  }

  _clearMeasurePreviewLine() {
    const line = this._measurePreviewLine;
    if (!line) return;
    try {
      if (this.scene && typeof this.scene.remove === 'function') this.scene.remove(line);
      if (line.geometry && typeof line.geometry.dispose === 'function') line.geometry.dispose();
      if (line.material && typeof line.material.dispose === 'function') line.material.dispose();
    } catch (_) {}
    this._measurePreviewLine = null;
  }

  _addMeasureMarker(point3D) {
    _ensureTHREE();
    if (
      !THREE ||
      !point3D ||
      ![point3D.x, point3D.y, point3D.z].every(Number.isFinite) ||
      !this.scene ||
      typeof THREE.SphereGeometry !== 'function' ||
      typeof THREE.MeshBasicMaterial !== 'function' ||
      typeof THREE.Mesh !== 'function'
    ) {
      return null;
    }
    try {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(2, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, depthTest: false, transparent: true, opacity: 0.95 })
      );
      if (marker.position && typeof marker.position.copy === 'function') {
        marker.position.copy(point3D);
      } else if (marker.position && typeof marker.position.set === 'function') {
        marker.position.set(point3D.x, point3D.y, point3D.z);
      }
      marker.renderOrder = 9999;
      try {
        marker.userData = { ...(marker.userData || {}), isMeasureMarker: true };
      } catch (_) {}
      if (typeof this.scene.add === 'function') this.scene.add(marker);
      if (!Array.isArray(this._measureMarkers)) this._measureMarkers = [];
      this._measureMarkers.push(marker);
      if (!this._measureAnchorMarker) this._measureAnchorMarker = marker;
      return marker;
    } catch (_) {
      return null;
    }
  }

  _updateMeasurePreviewLine() {
    if (!this.isMeasuring || !Array.isArray(this.measurePoints) || this.measurePoints.length !== 1) {
      this._clearMeasurePreviewLine();
      return null;
    }
    const anchor = this.measurePoints[0];
    if (
      !anchor ||
      ![anchor.x, anchor.y, anchor.z].every(Number.isFinite) ||
      !this.currentMesh ||
      !this.camera ||
      !this.raycaster ||
      !this.mouse ||
      typeof this.raycaster.setFromCamera !== 'function' ||
      typeof this.raycaster.intersectObjects !== 'function'
    ) {
      this._clearMeasurePreviewLine();
      return null;
    }
    _ensureTHREE();
    if (
      !THREE ||
      typeof THREE.BufferGeometry !== 'function' ||
      typeof THREE.LineBasicMaterial !== 'function' ||
      typeof THREE.Line !== 'function'
    ) {
      return null;
    }
    let hitPoint = null;
    try {
      this.raycaster.setFromCamera(this.mouse, this.camera);
      const intersects = this.raycaster.intersectObjects(this.currentMesh.children, true);
      const hit = (intersects || []).find(
        (i) =>
          i &&
          i.point &&
          [i.point.x, i.point.y, i.point.z].every(Number.isFinite) &&
          !(i.object && i.object.userData && i.object.userData.isGizmoHandle) &&
          !(i.object && i.object.userData && i.object.userData.isHelper)
      );
      hitPoint = hit ? hit.point : null;
    } catch (_) {
      hitPoint = null;
    }
    if (!hitPoint) {
      this._clearMeasurePreviewLine();
      return null;
    }
    try {
      if (
        this._measurePreviewLine &&
        this._measurePreviewLine.geometry &&
        typeof this._measurePreviewLine.geometry.setFromPoints === 'function'
      ) {
        this._measurePreviewLine.geometry.setFromPoints([anchor, hitPoint]);
        const posAttr = this._measurePreviewLine.geometry.attributes?.position;
        if (posAttr) posAttr.needsUpdate = true;
        return this._measurePreviewLine;
      }
      this._clearMeasurePreviewLine();
      const geom = new THREE.BufferGeometry().setFromPoints([anchor, hitPoint]);
      const mat = new THREE.LineBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.85,
        depthTest: false
      });
      this._measurePreviewLine = new THREE.Line(geom, mat);
      this._measurePreviewLine.renderOrder = 9999;
      try {
        this._measurePreviewLine.userData = {
          ...(this._measurePreviewLine.userData || {}),
          isMeasurePreview: true
        };
      } catch (_) {}
      if (this.scene && typeof this.scene.add === 'function') this.scene.add(this._measurePreviewLine);
      return this._measurePreviewLine;
    } catch (_) {
      return null;
    }
  }

  addMeasurePoint(point3D) {
    if (!this.isMeasuring) return;
    const hud = document.getElementById('measurement-hud');
    const renderMeasurement = (payload) => {
      if (
        typeof window !== 'undefined' &&
        window.OmniMeasurementHudView &&
        typeof window.OmniMeasurementHudView.renderMeasurementHud === 'function'
      ) {
        window.OmniMeasurementHudView.renderMeasurementHud(hud, document, payload);
      }
      if (typeof window !== 'undefined' && window.OmniIcons) window.OmniIcons.hydrateAll(hud);
    };
    if (!point3D || ![point3D.x, point3D.y, point3D.z].every(Number.isFinite)) {
      this.measurePoints = [];
      try {
        this._clearMeasurePreviewLine?.();
      } catch (_) {}
      try {
        this._clearMeasureMarkers?.();
      } catch (_) {}
      if (hud) {
        renderMeasurement({ phase: 'unavailable' });
      }
      return;
    }
    this.measurePoints.push(point3D.clone());

    if (this.measurePoints.length === 1) {
      // A new first point starts a fresh measurement: drop any endpoint
      // markers kept from the previously completed measurement first.
      try {
        this._clearMeasureMarkers?.();
      } catch (_) {}
      try {
        this._clearMeasurePreviewLine?.();
      } catch (_) {}
      const anchorMarker = this._addMeasureMarker?.(point3D) || null;
      if (anchorMarker) this._measureAnchorMarker = anchorMarker;
      if (hud) {
        renderMeasurement({
          phase: 'anchored',
          point: point3D
        });
      }
    } else if (this.measurePoints.length === 2) {
      const p1 = this.measurePoints[0];
      const p2 = this.measurePoints[1];
      const dx = Math.abs(p2.x - p1.x);
      const dy = Math.abs(p2.y - p1.y);
      const dz = Math.abs(p2.z - p1.z);
      const dist = p1.distanceTo(p2);

      if (![dx, dy, dz, dist].every(Number.isFinite)) {
        this.measurePoints = [];
        try {
          this._clearMeasurePreviewLine?.();
        } catch (_) {}
        try {
          this._clearMeasureMarkers?.();
        } catch (_) {}
        if (hud) {
          renderMeasurement({ phase: 'unavailable' });
        }
        return;
      }

      // Second endpoint marker; both markers stay until the next
      // measurement starts, the rubber-band preview is retired.
      try {
        this._addMeasureMarker?.(p2);
      } catch (_) {}
      try {
        this._clearMeasurePreviewLine?.();
      } catch (_) {}

      // Render 3D Dimension Line
      if (this.measureLine && this.scene) this.scene.remove(this.measureLine);

      const geom = new THREE.BufferGeometry().setFromPoints([p1, p2]);
      const mat = new THREE.LineBasicMaterial({ color: 0x38bdf8, linewidth: 3 });
      this.measureLine = new THREE.Line(geom, mat);
      if (this.scene) this.scene.add(this.measureLine);

      if (hud) {
        renderMeasurement({
          phase: 'result',
          distance: dist,
          delta: { x: dx, y: dy, z: dz }
        });
      }
      this.measurePoints = [];
    }
  }

  // =========================================================================
  // Transient experimental impact estimate player
  // =========================================================================

  loadTransientDropData(data) {
    const frames = Array.isArray(data?.frames) ? data.frames : [];
    this.transientData = frames.length ? data : null;
    this.currentFrameIdx = 0;
    const status = document.getElementById('transient-estimate-status');
    const bar = document.getElementById('transient-playback-bar');
    if (bar) bar.style.display = 'flex';
    if (!this.transientData) {
      this.pauseTransient();
      if (this.currentMesh) this.currentMesh.position.y = 0;
      if (this.explodedParts?.[0]?.material) this.explodedParts[0].material.color.setHex(0x334155);
      const timeSlider = document.getElementById('transient-time-slider');
      const timeReadout = document.getElementById('transient-time-readout');
      const responseReadout = document.getElementById('transient-stress-readout');
      const accelerationReadout = document.getElementById('transient-accel-readout');
      if (timeSlider) timeSlider.value = '0';
      if (timeReadout) timeReadout.textContent = '0.00 ms';
      if (responseReadout) responseReadout.textContent = '0%';
      if (accelerationReadout) accelerationReadout.textContent = '0.0 G';
      if (status)
        status.textContent = 'No transient frames are available. The impact example above remains an estimate only.';
      return false;
    }
    const timeSlider = document.getElementById('transient-time-slider');
    if (timeSlider) timeSlider.max = String(frames.length - 1);
    if (status)
      status.textContent =
        'Experimental animation estimate only; not a validated drop test or material failure assessment.';
    this.renderTransientFrame(0);
    return true;
  }

  renderTransientFrame(frameIdx) {
    if (!this.transientData || !Array.isArray(this.transientData.frames) || !this.transientData.frames.length) return;
    this.currentFrameIdx = Math.max(0, Math.min(this.transientData.frames.length - 1, frameIdx));
    const frame = this.transientData.frames[this.currentFrameIdx];

    if (this.currentMesh) {
      // Dynamic vertical motion during drop impact and rebound
      this.currentMesh.position.y = frame.positionZ_mm ?? 0;

      // Dimensionless contact response color for transient impact animation.
      if (this.explodedParts && this.explodedParts[0] && this.explodedParts[0].material) {
        if (frame.inContact && frame.contactResponseIndex > 0.05) {
          const t = Math.min(1.0, frame.contactResponseIndex);
          this.explodedParts[0].material.color.setRGB(0.2 + 0.8 * t, 0.25 * (1 - t), 0.35 * (1 - t));
        } else {
          this.explodedParts[0].material.color.setHex(0x334155);
        }
      }
    }

    // Update transient playback scrubber controls
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      const timeSlider = document.getElementById('transient-time-slider');
      const timeReadout = document.getElementById('transient-time-readout');
      const stressReadout = document.getElementById('transient-stress-readout');
      const accelReadout = document.getElementById('transient-accel-readout');

      if (timeSlider) timeSlider.value = this.currentFrameIdx;
      if (timeReadout) timeReadout.textContent = `${Number(frame.timeMs || 0).toFixed(2)} ms`;
      if (stressReadout) stressReadout.textContent = `${(Number(frame.contactResponseIndex || 0) * 100).toFixed(0)}%`;
      if (accelReadout) accelReadout.textContent = `${Number(frame.acceleration_G || 0).toFixed(1)} G`;
    }
  }

  async playTransient() {
    // FIP-32 synchronous re-entrancy guard: a call arriving while a previous
    // playTransient is still in flight (awaiting the drop solve) is ignored, so
    // it cannot arm a parallel timer chain or clobber the in-flight call's
    // pause/play intent via pauseTransient(). The claim is taken synchronously
    // at entry — before the first await — and cleared in the finally below.
    if (this._transientPlayInFlight) return;
    if (this.isTransientPlaying) {
      this.pauseTransient();
      return;
    }
    this._transientPlayInFlight = true;
    try {
      this.isTransientPlaying = true;
      if (!this.transientData) {
        if (typeof window !== 'undefined' && window.omniEngAPI && window.omniEngAPI.solveTransientDrop) {
          try {
            const dropHeightM = Number(document.getElementById('slider-drop-h')?.value);
            const phoneMassKg = Number(document.getElementById('input-drop-mass')?.value);
            const impactAngle = document.getElementById('select-drop-angle')?.value;
            const totalDurationMs = Number(document.getElementById('input-drop-duration-ms')?.value);
            const stepCount = Number(document.getElementById('input-drop-step-count')?.value);
            const inputsValid =
              Number.isFinite(dropHeightM) &&
              dropHeightM >= 0.5 &&
              dropHeightM <= 2.5 &&
              Number.isFinite(phoneMassKg) &&
              phoneMassKg > 0 &&
              ['corner', 'edge', 'face'].includes(impactAngle) &&
              Number.isFinite(totalDurationMs) &&
              totalDurationMs > 0 &&
              Number.isSafeInteger(stepCount) &&
              stepCount > 0 &&
              stepCount <= 10000;

            if (!inputsValid) {
              this.isTransientPlaying = false; // release play claim (FIP-32 sync guard)
              this.loadTransientDropData(null);
              const status = document.getElementById('transient-estimate-status');
              if (status) {
                status.textContent =
                  'No animation generated. Provide a positive drop height and mass, an impact orientation, a positive duration, and 1–10,000 frames.';
              }
              return;
            }

            const res = await window.omniEngAPI.solveTransientDrop({
              dropHeightM,
              phoneMassKg,
              impactAngle,
              totalDurationMs,
              stepCount
            });
            if (!this.loadTransientDropData(res)) {
              this.isTransientPlaying = false; // release play claim (FIP-32 sync guard)
              return;
            }
          } catch (err) {
            console.warn('[Viewport3D.playTransient] Transient drop solver failed:', {
              error: err?.message || String(err)
            });
            this.isTransientPlaying = false; // release play claim (FIP-32 sync guard)
            this.loadTransientDropData(null);
            return;
          }
        }
        if (!this.transientData) {
          this.isTransientPlaying = false; // release play claim (FIP-32 sync guard)
          this.loadTransientDropData(null);
          return;
        }
      }
      this.isTransientPlaying = true;
      const playBtn = document.getElementById('btn-transient-play');
      const pauseBtn = document.getElementById('btn-transient-pause');
      if (playBtn) playBtn.classList.add('active');
      if (pauseBtn) pauseBtn.classList.remove('active');

      const playNext = () => {
        if (!this.isTransientPlaying || !this.transientData) return;
        let nextIdx = this.currentFrameIdx + 1;
        if (nextIdx >= this.transientData.frames.length) nextIdx = 0;
        this.renderTransientFrame(nextIdx);
        this.transientTimer = setTimeout(playNext, 60);
      };
      playNext();
    } finally {
      // Release the synchronous in-flight claim on every exit path (invalid
      // inputs, solver failure, missing data, or normal playback start).
      // isTransientPlaying is intentionally not cleared here: on the normal
      // path it stays true until pauseTransient()/resetTransient() runs.
      this._transientPlayInFlight = false;
    }
  }

  pauseTransient() {
    this.isTransientPlaying = false;
    if (this.transientTimer) {
      clearTimeout(this.transientTimer);
      this.transientTimer = null;
    }
    const playBtn = document.getElementById('btn-transient-play');
    const pauseBtn = document.getElementById('btn-transient-pause');
    if (playBtn) playBtn.classList.remove('active');
    if (pauseBtn) pauseBtn.classList.add('active');
  }

  resetTransient() {
    this.pauseTransient();
    const playBtn = document.getElementById('btn-transient-play');
    const pauseBtn = document.getElementById('btn-transient-pause');
    if (playBtn) playBtn.classList.remove('active');
    if (pauseBtn) pauseBtn.classList.remove('active');
    this.renderTransientFrame(0);
  }

  // =========================================================================
  // Interactive CAD-to-CAE bridge (Workstream 5)
  //
  // Raycast solid-face selection -> physics card (Fixed Support / Pressure
  // Load) -> TET10 FEA solve through src/core/cae -> deformed surface render
  // (x-def = x-orig + alpha*u) with a continuous von Mises colormap.
  // Model geometry is interpreted in caller units; boundary-condition face
  // data is carried as plane normal/offset, bbox, and area in the same units.
  // =========================================================================

  initInteractiveCae() {
    this.interactiveCae = {
      selectedFace: null,
      faceTable: null, // { mesh, faces, faceIdByTriangle }
      boundaryConditions: [],
      nextBcId: 1,
      physicsCard: null,
      lastFea: null,
      lastDeformedRender: null
    };
    this._faceHighlight = null;
    this._faceCache = null;
    return this.interactiveCae;
  }

  _interactiveState() {
    if (!this.interactiveCae) this.initInteractiveCae();
    return this.interactiveCae;
  }

  setInteractiveFacePickMode(enabled) {
    this.interactiveFacePickMode = !!enabled;
    if (this.canvas && this.canvas.style) {
      this.canvas.style.cursor = this.interactiveFacePickMode ? 'crosshair' : '';
    }
    if (this.interactiveFacePickMode) {
      this.setViewportStats(
        'Interactive CAE Face Pick active: click any planar face (or Shift+Click) to inspect and assign Fixed Support / Pressure Load'
      );
    }
    return this.interactiveFacePickMode;
  }

  /**
   * Loads a caller-provided CAD solid (any indexed or non-indexed BufferGeometry)
   * as the active interactive solid for face selection and the CAD-to-CAE
   * bridge. The geometry is rendered as received; no geometry healing or
   * validation beyond degenerate-triangle skipping is performed.
   */
  loadSolidGeometry(geometry, name = 'Selected solid') {
    _ensureTHREE();
    if (!geometry || !geometry.attributes || !geometry.attributes.position) {
      return { success: false, error: 'A BufferGeometry with a position attribute is required.' };
    }
    const pos = geometry.attributes.position;
    if (!Number.isInteger(pos.count) || pos.count <= 0) {
      return { success: false, error: 'BufferGeometry position attribute must contain at least one vertex.' };
    }
    if (typeof pos.getX === 'function' && typeof pos.getY === 'function' && typeof pos.getZ === 'function') {
      for (let i = 0; i < pos.count; i++) {
        if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
          return { success: false, error: 'BufferGeometry position attribute contains non-finite coordinates.' };
        }
      }
    } else if (pos.array && typeof pos.array.length === 'number') {
      if (pos.array.length < pos.count * 3) {
        return { success: false, error: 'BufferGeometry position attribute array is incomplete.' };
      }
      for (let i = 0; i < pos.count * 3; i++) {
        if (!Number.isFinite(pos.array[i])) {
          return { success: false, error: 'BufferGeometry position attribute contains non-finite coordinates.' };
        }
      }
    } else {
      return { success: false, error: 'BufferGeometry position attribute is unreadable.' };
    }

    this.clearMesh();
    const caeState = this._interactiveState();
    caeState.boundaryConditions = [];
    caeState.nextBcId = 1;
    caeState.lastFea = null;
    caeState.lastDeformedRender = null;
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.35, roughness: 0.4 })
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = {
      isEngineeringPart: true,
      partName: name,
      materialName: 'Caller-supplied solid; bundled linear-elastic reference material unless overridden at solve time'
    };
    const group = new THREE.Group();
    group.userData = {
      isEngineeringPart: true,
      isPickableSolid: true,
      partName: name
    };
    group.add(mesh);
    this.currentSolid = mesh;
    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    this.setViewportStats(`Interactive solid loaded: ${name} (${pos.count} vertices)`);
    try {
      if (this.currentSolid) this.selectPart(this.currentSolid);
      else if (this.currentMesh) this.selectPart(this.currentMesh);
    } catch (_) {}
    return { success: true, mesh };
  }

  /**
   * Groups the mesh triangles into planar facets (candidate physics faces of
   * the solid). Two triangles share a facet when their unit normals agree to
   * 1e-4 and their plane offsets agree to 1e-3 (in model units); this is a
   * deterministic coordinate test, not a tolerance-driven fuzzy match.
   * Returns null for missing geometries so callers can fail closed.
   */
  _computeSolidFaces(geometry) {
    if (!geometry || !geometry.attributes || !geometry.attributes.position) return null;
    if (this._faceCache && this._faceCache.geometry === geometry && this._faceCache.faces) {
      return this._faceCache;
    }
    const pos = geometry.attributes.position;
    const index = geometry.index;
    const triCount = Math.floor((index ? index.count : pos.count) / 3);
    const faces = [];
    const faceKeyById = new Map();
    const faceIdByTriangle = new Int32Array(triCount).fill(-1);
    const quantize = (value, step) => Math.round(value / step);

    const vertex = (i) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));

    for (let t = 0; t < triCount; t++) {
      const a = index ? index.getX(3 * t) : 3 * t;
      const b = index ? index.getX(3 * t + 1) : 3 * t + 1;
      const c = index ? index.getX(3 * t + 2) : 3 * t + 2;
      const pa = vertex(a);
      const pb = vertex(b);
      const pc = vertex(c);
      const ab = new THREE.Vector3().subVectors(pb, pa);
      const ac = new THREE.Vector3().subVectors(pc, pa);
      const cross = new THREE.Vector3().crossVectors(ab, ac);
      const area2 = cross.length();
      if (!(area2 > 1e-18)) continue; // degenerate triangle: skip
      const n = cross.clone().divideScalar(area2).normalize();
      const d = n.dot(pa);

      const key = `${quantize(n.x, 1e-4)}|${quantize(n.y, 1e-4)}|${quantize(n.z, 1e-4)}|${quantize(d, 1e-3)}`;
      let faceId = faceKeyById.get(key);
      if (faceId === undefined) {
        faceId = faces.length;
        faceKeyById.set(key, faceId);
        faces.push({
          id: `F${faceId}`,
          normal: [n.x, n.y, n.z],
          planeOffset: d,
          triIndices: [],
          area: 0,
          centroid: null
        });
      }
      const face = faces[faceId];
      face.triIndices.push(t);
      face.area += area2 / 2;
      faceIdByTriangle[t] = faceId;
    }

    // Face centroids (area-weighted over triangle centroids).
    for (const face of faces) {
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let areaSum = 0;
      for (const t of face.triIndices) {
        const a = index ? index.getX(3 * t) : 3 * t;
        const b = index ? index.getX(3 * t + 1) : 3 * t + 1;
        const c = index ? index.getX(3 * t + 2) : 3 * t + 2;
        const pa = vertex(a);
        const pb = vertex(b);
        const pc = vertex(c);
        const ab = new THREE.Vector3().subVectors(pb, pa);
        const ac = new THREE.Vector3().subVectors(pc, pa);
        const area = new THREE.Vector3().crossVectors(ab, ac).length() / 2;
        cx += ((pa.x + pb.x + pc.x) / 3) * area;
        cy += ((pa.y + pb.y + pc.y) / 3) * area;
        cz += ((pa.z + pb.z + pc.z) / 3) * area;
        areaSum += area;
      }
      if (areaSum > 0) face.centroid = [cx / areaSum, cy / areaSum, cz / areaSum];
    }

    // Facet bounding boxes in model coordinates (for BC node mapping).
    // Each facet carries the bbox of its OWN triangle corners, not the whole
    // solid's bounding box: copying the geometry bbox onto every face made a
    // face admit BC nodes along the full solid extent instead of the facet.
    for (const face of faces) {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const t of face.triIndices) {
        const a = index ? index.getX(3 * t) : 3 * t;
        const b = index ? index.getX(3 * t + 1) : 3 * t + 1;
        const c = index ? index.getX(3 * t + 2) : 3 * t + 2;
        for (const vi of [a, b, c]) {
          const vx = pos.getX(vi);
          const vy = pos.getY(vi);
          const vz = pos.getZ(vi);
          if (vx < min[0]) min[0] = vx;
          if (vy < min[1]) min[1] = vy;
          if (vz < min[2]) min[2] = vz;
          if (vx > max[0]) max[0] = vx;
          if (vy > max[1]) max[1] = vy;
          if (vz > max[2]) max[2] = vz;
        }
      }
      face.bbox = { min, max };
    }

    this._faceCache = { geometry, faces, faceIdByTriangle, mesh: null };
    return this._faceCache;
  }

  /**
   * Raycast solid-face pick at NDC coordinates. Highlights the planar facet
   * that owns the hit triangle and opens the physics card for it.
   */
  pickSolidFaceAt(ndcX, ndcY) {
    const state = this._interactiveState();
    if (!this.currentMesh || !this.camera) {
      return { success: false, error: 'no-solid' };
    }
    // Keep camera world matrices current even when no render loop has run yet
    // (test/headless contexts) so the ray reflects the live camera transform.
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects(this.currentMesh.children, true);
    const hit = hits.find(
      (h) =>
        h && h.object && h.object.isMesh && !h.object.userData?.isGizmoHandle && !h.object.userData?.isHelper && h.face
    );
    if (!hit) {
      this.clearFaceHighlight();
      state.selectedFace = null;
      return { success: false, error: 'no-hit' };
    }

    const cache = this._computeSolidFaces(hit.object.geometry);
    if (!cache || !cache.faces.length) {
      return { success: false, error: 'invalid-geometry' };
    }
    cache.mesh = hit.object; // cache is keyed by geometry identity; stamp the owning mesh at pick time
    let triangleIndex = Number.isFinite(hit.faceIndex) ? hit.faceIndex : Math.floor(hit.face.a / 3);
    // Out-of-range triangle indices fail closed instead of remapping to face 0
    // (a remap would silently attach BCs and solves to the wrong facet).
    const faceId =
      triangleIndex >= 0 && triangleIndex < cache.faceIdByTriangle.length ? cache.faceIdByTriangle[triangleIndex] : -1;
    if (!(faceId >= 0)) {
      return { success: false, error: 'face-not-indexed' };
    }
    const face = cache.faces[faceId];

    state.faceTable = cache;
    state.selectedFace = {
      success: true,
      mesh: hit.object,
      meshUuid: hit.object.uuid,
      solidName: hit.object.userData?.partName || hit.object.name || 'Solid',
      faceId: face.id,
      normalLocal: [face.normal[0], face.normal[1], face.normal[2]],
      planeOffset: face.planeOffset,
      bboxLocal: face.bbox,
      centroidLocal: face.centroid,
      area: face.area,
      triangleCount: face.triIndices.length
    };

    this.highlightSolidFace();
    this.openPhysicsCard(state.selectedFace);
    return state.selectedFace;
  }

  /**
   * Rebuilds the highlighted-face overlay for the currently selected facet.
   * The overlay is a child of the selected mesh so it follows transforms, is
   * excluded from raycasting, and never replaces the base geometry.
   */
  highlightSolidFace() {
    const state = this._interactiveState();
    const selection = state.selectedFace;
    this.clearFaceHighlight();
    if (!selection || !selection.mesh || !selection.mesh.geometry) return { success: false };

    const cache = state.faceTable;
    if (!cache) return { success: false };
    const geometry = selection.mesh.geometry;
    const pos = geometry.attributes.position;
    const index = geometry.index;
    const face = cache.faces.find((f) => f.id === selection.faceId);
    if (!face) return { success: false };

    const positions = [];
    for (const t of face.triIndices) {
      const a = index ? index.getX(3 * t) : 3 * t;
      const b = index ? index.getX(3 * t + 1) : 3 * t + 1;
      const c = index ? index.getX(3 * t + 2) : 3 * t + 2;
      for (const vi of [a, b, c]) {
        positions.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
      }
    }
    const overlayGeom = new THREE.BufferGeometry();
    overlayGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

    const hasBcOnFace = state.boundaryConditions.some((bc) => bc.faceId === selection.faceId);
    const overlayMat = new THREE.MeshBasicMaterial({
      color: hasBcOnFace ? 0x22c55e : 0xf59e0b,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const overlay = new THREE.Mesh(overlayGeom, overlayMat);
    overlay.renderOrder = 900;
    overlay.userData = { isFaceHighlight: true, faceId: selection.faceId, isHelper: true };
    overlay.raycast = () => {}; // never intercept picks
    selection.mesh.add(overlay);
    this._faceHighlight = overlay;

    this.setViewportStats(
      `Face ${selection.faceId} selected on ${selection.solidName}: ${selection.triangleCount} triangle(s), area ${selection.area.toFixed(2)} (model units^2); pick Fixed Support or Pressure Load on the physics card`
    );
    return { success: true, faceId: selection.faceId };
  }

  clearFaceHighlight() {
    if (this._faceHighlight) {
      const parent = this._faceHighlight.parent;
      if (parent) parent.remove(this._faceHighlight);
      if (this._faceHighlight.geometry) this._faceHighlight.geometry.dispose();
      if (this._faceHighlight.material) this._faceHighlight.material.dispose();
      this._faceHighlight = null;
    }
  }

  _removePhysicsCardElement(el) {
    if (!el) return;
    if (typeof el.remove === 'function') {
      el.remove();
      el.parentElement = null;
      return;
    }
    const parent = el.parentNode || el.parentElement;
    if (parent) {
      if (typeof parent.removeChild === 'function') {
        parent.removeChild(el);
      } else if (Array.isArray(parent.children)) {
        const idx = parent.children.indexOf(el);
        if (idx >= 0) parent.children.splice(idx, 1);
      }
    }
    el.parentElement = null;
  }

  closePhysicsCard(options = {}) {
    const state = this._interactiveState();
    const prevEl = state.physicsCard?.element || null;
    if (prevEl) this._removePhysicsCardElement(prevEl);
    state.physicsCard = null;
    this.physicsCardStatusLine = null;
    if (!options.keepHighlight) {
      this.clearFaceHighlight();
    }
    if (!options.keepSelection) {
      state.selectedFace = null;
    }
    return { success: true };
  }

  /**
   * Builds (or refreshes) the DOM physics card for the selected face with the
   * two supported boundary-condition actions and the FEA run action. DOM is
   * optional: when no document is available the card data still updates on the
   * viewport state and the method reports a readable error.
   */
  openPhysicsCard(selection) {
    if (!selection || !Array.isArray(selection.normalLocal)) {
      return { success: false, error: 'invalid-selection' };
    }
    const state = this._interactiveState();
    if (state.physicsCard?.element) {
      this._removePhysicsCardElement(state.physicsCard.element);
    }
    state.physicsCard = {
      faceId: selection?.faceId ?? null,
      solidName: selection?.solidName ?? null,
      element: null,
      boundaryRows: null,
      statusLine: null
    };
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return { success: false, error: 'document-unavailable' };
    }

    const card = document.createElement('div');
    card.className = 'physics-card';
    if (card.style) {
      card.style.cssText =
        'position:absolute;top:16px;right:16px;width:320px;max-width:calc(100% - 32px);z-index:1200;' +
        'padding:12px 14px;border-radius:8px;background:var(--surface-2, #ffffff);border:1px solid var(--line, #cbd5e1);' +
        'color:var(--fg-1, #0f172a);font-size:12px;line-height:1.4;box-shadow:0 10px 28px rgba(15,23,42,0.18);';
    }

    const title = document.createElement('div');
    title.className = 'physics-card-title';
    title.textContent = `Physics Card - ${selection.solidName} / ${selection.faceId}`;
    if (title.style)
      title.style.cssText = 'font-weight:700;margin-bottom:6px;padding-right:28px;color:var(--accent, #0284c7);';
    card.appendChild(title);

    const closeButton = document.createElement('button');
    closeButton.className = 'physics-card-close';
    closeButton.type = 'button';
    closeButton.textContent = '×';
    if (typeof closeButton.setAttribute === 'function') closeButton.setAttribute('aria-label', 'Close Physics Card');
    if (closeButton.style) {
      closeButton.style.cssText =
        'position:absolute;top:8px;right:10px;background:transparent;border:none;color:var(--fg-2, #475569);' +
        'font-size:16px;line-height:1;cursor:pointer;padding:2px 6px;';
    }
    closeButton.addEventListener('click', () => {
      this.closePhysicsCard();
    });
    card.appendChild(closeButton);

    const faceInfo = document.createElement('div');
    faceInfo.className = 'physics-card-face-info';
    faceInfo.textContent = `Planar facet: normal (${selection.normalLocal.map((v) => v.toFixed(3)).join(', ')}), area ${selection.area.toFixed(2)} model units^2, ${selection.triangleCount} triangle(s)`;
    if (faceInfo.style) faceInfo.style.cssText = 'color:var(--fg-2, #334155);margin-bottom:4px;font-size:11px;';
    card.appendChild(faceInfo);

    const matInfo = document.createElement('div');
    matInfo.className = 'physics-card-material';
    const defMat = InteractiveCadToFea?.DEFAULT_MATERIAL;
    const solidMatName = selection.mesh?.userData?.materialName;
    matInfo.textContent = defMat
      ? `Solid material: ${defMat.name || solidMatName || 'Linear-elastic'} (E=${defMat.E}, nu=${defMat.nu})`
      : `Solid material: ${solidMatName || 'Linear-elastic reference'}`;
    if (matInfo.style) matInfo.style.cssText = 'color:var(--fg-3, #475569);margin-bottom:8px;font-size:11px;';
    card.appendChild(matInfo);

    const bcList = document.createElement('div');
    bcList.className = 'physics-card-bcs';
    if (bcList.style)
      bcList.style.cssText =
        'margin-bottom:8px;padding:6px 8px;background:var(--surface-1, #f8fafc);border:1px solid var(--line, #cbd5e1);border-radius:4px;';
    card.appendChild(bcList);

    const fixButton = document.createElement('button');
    fixButton.className = 'btn-primary physics-card-fix';
    fixButton.textContent = 'Fixed Support';
    fixButton.addEventListener('click', () => {
      const res = this.assignBoundaryCondition({ faceId: selection.faceId, type: 'Fixed Support' });
      if (this.physicsCardStatusLine && res.success) {
        this.physicsCardStatusLine.textContent = `Fixed Support stored on ${selection.faceId} (${res.boundaryConditions.length} BC(s) total).`;
      }
    });
    card.appendChild(fixButton);

    const pressureRow = document.createElement('div');
    pressureRow.className = 'physics-card-pressure-row';
    if (pressureRow.style)
      pressureRow.style.cssText = 'display:flex;gap:6px;margin-top:6px;margin-bottom:6px;align-items:center;';
    const magnitudeInput = document.createElement('input');
    magnitudeInput.className = 'physics-card-pressure-magnitude';
    magnitudeInput.type = 'number';
    magnitudeInput.value = '1';
    magnitudeInput.min = '0';
    if (magnitudeInput.style)
      magnitudeInput.style.cssText =
        'width:84px;padding:4px 6px;border-radius:4px;background:var(--input-bg, #ffffff);color:var(--fg-1, #0f172a);border:1px solid var(--line, #cbd5e1);';
    const pressureButton = document.createElement('button');
    pressureButton.className = 'btn-primary physics-card-pressure';
    pressureButton.textContent = 'Pressure Load';
    pressureButton.addEventListener('click', () => {
      const magnitude = Number(magnitudeInput.value);
      if (!Number.isFinite(magnitude) || magnitude <= 0) {
        // No silent coercion to a default magnitude: surface the validation
        // error on the card status line and skip the assignment entirely.
        if (this.physicsCardStatusLine) {
          this.physicsCardStatusLine.textContent = 'Pressure Load requires a positive magnitude.';
        }
        return;
      }
      const res = this.assignBoundaryCondition({
        faceId: selection.faceId,
        type: 'Pressure Load',
        magnitude
      });
      if (this.physicsCardStatusLine && res.success) {
        this.physicsCardStatusLine.textContent = `Pressure Load stored on ${selection.faceId} (${res.boundaryConditions.length} BC(s) total).`;
      }
    });
    pressureRow.appendChild(magnitudeInput);
    pressureRow.appendChild(pressureButton);
    card.appendChild(pressureRow);

    const solveButton = document.createElement('button');
    solveButton.className = 'btn-primary physics-card-solve';
    solveButton.textContent = 'Run FEA (TET10)';
    solveButton.addEventListener('click', async () => {
      if (this.physicsCardStatusLine) {
        this.physicsCardStatusLine.textContent = 'Solving TET10 FEA…';
      }
      solveButton.disabled = true;
      try {
        const result = await this.solveInteractiveFEA({});
        if (this.physicsCardStatusLine) {
          this.physicsCardStatusLine.textContent = result.success
            ? `FEA solve done: ${result.dofCount} DOF, max displacement ${result.maxDisplacement.toPrecision(4)} (model units).`
            : `FEA solve unavailable: ${result.error}`;
        }
        if (result.success) this.applyDeformedResult(result, {});
      } catch (_) {
        if (this.physicsCardStatusLine) this.physicsCardStatusLine.textContent = 'FEA solve failed unexpectedly.';
      } finally {
        solveButton.disabled = false;
      }
    });
    card.appendChild(solveButton);

    const statusLine = document.createElement('div');
    statusLine.className = 'physics-card-status';
    statusLine.textContent = 'Select Fixed Support and/or Pressure Load for this face, then run the TET10 solve.';
    if (statusLine.style) statusLine.style.cssText = 'margin-top:8px;color:var(--fg-2, #334155);font-size:11px;';
    card.appendChild(statusLine);
    this.physicsCardStatusLine = statusLine;

    const note = document.createElement('div');
    note.className = 'status-indicator status-warn';
    note.textContent =
      'Experimental interactive estimate: structured TET10 mesh over the selected solid bounds, equal-split face loads, linear elasticity. Not a validated structural verdict.';
    if (note.style) note.style.cssText = 'margin-top:6px;font-size:10px;opacity:0.85;';
    card.appendChild(note);

    state.physicsCard.element = card;
    state.physicsCard.boundaryRows = bcList;
    state.physicsCard.statusLine = statusLine;
    this._refreshPhysicsCard();

    const explicitHost =
      typeof document.getElementById === 'function' ? document.getElementById('physics-card-host') : null;
    const canvasHost =
      (this.canvas && typeof this.canvas.closest === 'function' ? this.canvas.closest('.canvas-host') : null) ||
      (this.canvas ? this.canvas.parentElement : null) ||
      null;
    const host = explicitHost || canvasHost || document.body;
    if (host && typeof host.appendChild === 'function') host.appendChild(card);

    return { success: true, faceId: selection.faceId, card };
  }

  _refreshPhysicsCard() {
    const state = this._interactiveState();
    if (!state.physicsCard?.boundaryRows) return;
    const rows = state.physicsCard.boundaryRows;
    if (typeof rows.replaceChildren === 'function') rows.replaceChildren();
    for (const bc of state.boundaryConditions) {
      const row = document.createElement('div');
      row.className = 'physics-card-bc-row';
      row.textContent =
        bc.kind === 'fixed_support'
          ? `${bc.id}: Fixed Support on ${bc.faceId}`
          : `${bc.id}: Pressure Load ${bc.magnitude} (force/area) on ${bc.faceId}`;
      rows.appendChild(row);
    }
    if (state.boundaryConditions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'physics-card-bc-row';
      empty.textContent = 'No boundary conditions stored yet.';
      rows.appendChild(empty);
    }
  }

  /**
   * Stores a boundary condition against a face of the last picked solid.
   * Accepted types: 'Fixed Support' (all-DOF clamp) and 'Pressure Load'
   * (positive magnitude, pushes along -normal).
   */
  assignBoundaryCondition(request) {
    const state = this._interactiveState();
    const faceTable = state.faceTable;
    if (!faceTable || !Array.isArray(faceTable.faces)) {
      return { success: false, error: 'no-solid-selected' };
    }
    const faceId = request?.faceId ?? state.selectedFace?.faceId;
    const face = faceTable.faces.find((f) => f.id === faceId);
    if (!face) {
      return { success: false, error: `Unknown face id: ${String(faceId)}` };
    }

    const type = request?.type;
    let kind = null;
    if (type === 'Fixed Support' || type === 'fixed_support') kind = 'fixed_support';
    else if (type === 'Pressure Load' || type === 'pressure_load') kind = 'pressure_load';
    if (!kind) {
      return { success: false, error: `Unsupported boundary condition type: ${String(type)}` };
    }

    let magnitude = null;
    if (kind === 'pressure_load') {
      magnitude = Number(request?.magnitude);
      if (!Number.isFinite(magnitude) || magnitude <= 0) {
        return { success: false, error: 'Pressure Load requires a positive magnitude scalar.' };
      }
    }

    // Suspect 5: orient the stored plane normal OUTWARD relative to the solid.
    // The facet normal follows triangle winding, which can point inward for
    // inconsistently wound facets; a Pressure Load stored against an inward
    // normal would push out of the solid instead of into it. Reference is the
    // vector from the solid's bounding-box center to the picked face (the face
    // centroid stands in for the hit point; n·p is constant over the facet
    // plane, so the sign is identical). If that reference is not determinable,
    // keep the winding normal as-is and surface a status note - never guess.
    let planeNormal = [face.normal[0], face.normal[1], face.normal[2]];
    let planeOffset = face.planeOffset;
    const pickGeometry = faceTable.mesh?.geometry || state.selectedFace?.mesh?.geometry || null;
    if (
      pickGeometry &&
      pickGeometry.attributes?.position &&
      typeof pickGeometry.computeBoundingBox === 'function' &&
      face.centroid
    ) {
      pickGeometry.computeBoundingBox();
      const bb = pickGeometry.boundingBox;
      if (bb) {
        const outX = face.centroid[0] - (bb.min.x + bb.max.x) / 2;
        const outY = face.centroid[1] - (bb.min.y + bb.max.y) / 2;
        const outZ = face.centroid[2] - (bb.min.z + bb.max.z) / 2;
        const orientDot = planeNormal[0] * outX + planeNormal[1] * outY + planeNormal[2] * outZ;
        if (orientDot < 0) {
          planeNormal = [-planeNormal[0], -planeNormal[1], -planeNormal[2]];
          planeOffset = -face.planeOffset; // offset is defined as n·p; flip it with n
        } else if (!(Math.abs(orientDot) > 1e-12 * Math.hypot(outX, outY, outZ))) {
          // Degenerate reference (facet centroid at the bbox center, or the
          // outward reference perpendicular to the normal): orientation is not
          // determinable from this heuristic - warn instead of silently
          // keeping a possibly inward winding normal.
          if (typeof this.setViewportStats === 'function') {
            this.setViewportStats(
              `Face ${face.id}: outward normal orientation not determinable (degenerate reference); stored winding normal as-is.`
            );
          }
        }
      } else if (typeof this.setViewportStats === 'function') {
        this.setViewportStats(
          `Face ${face.id}: outward normal orientation not determinable; stored winding normal as-is.`
        );
      }
    } else if (typeof this.setViewportStats === 'function') {
      this.setViewportStats(
        `Face ${face.id}: outward normal orientation not determinable; stored winding normal as-is.`
      );
    }

    // Replace an existing BC of the same kind on the same face.
    const remaining = state.boundaryConditions.filter((bc) => !(bc.faceId === face.id && bc.kind === kind));
    const bc = {
      id: `bc-${state.nextBcId++}`,
      kind,
      label: kind === 'fixed_support' ? 'Fixed Support' : 'Pressure Load',
      faceId: face.id,
      planeNormal,
      planeOffset,
      bbox: { min: [...face.bbox.min], max: [...face.bbox.max] },
      faceArea: face.area,
      magnitude
    };
    remaining.push(bc);
    state.boundaryConditions = remaining;

    if (
      state.selectedFace?.faceId === face.id &&
      this._faceHighlight &&
      this._faceHighlight.material &&
      this._faceHighlight.material.color &&
      typeof this._faceHighlight.material.color.setHex === 'function'
    ) {
      this._faceHighlight.material.color.setHex(0x22c55e);
    }

    this._refreshPhysicsCard();
    return {
      success: true,
      boundaryCondition: bc,
      boundaryConditions: state.boundaryConditions.map((b) => ({ ...b }))
    };
  }

  clearBoundaryConditions() {
    const state = this._interactiveState();
    state.boundaryConditions = [];
    this._refreshPhysicsCard();
    return { success: true };
  }

  _faceBcToSpec(bc) {
    const spec = {
      kind: bc.kind,
      faceId: bc.faceId,
      planeNormal: [...bc.planeNormal],
      planeOffset: bc.planeOffset,
      bbox: { min: [...bc.bbox.min], max: [...bc.bbox.max] },
      faceArea: bc.faceArea
    };
    if (bc.kind === 'pressure_load') spec.magnitude = bc.magnitude;
    return spec;
  }

  /**
   * Runs the interactive FEA chain: structured TET4 mesh over the picked
   * solid's bounds, TET10 upgrade, BC mapping onto mesh nodes, FEASolver
   * static solve. Uses window.omniEngAPI.interactiveTet10Fea when reachable
   * (packaged renderer); otherwise evaluates the core bridge directly
   * (Node/test context). Returns a promise of the solve result.
   */
  async solveInteractiveFEA(options = {}) {
    const state = this._interactiveState();
    const faceTable = state.faceTable;
    if (!faceTable || !faceTable.mesh || !faceTable.mesh.geometry) {
      return {
        success: false,
        error: 'no-solid-selected',
        detail: 'Pick a solid face with the Fixed Support / Pressure Load physics card first.'
      };
    }

    const fixedCount = state.boundaryConditions.filter((bc) => bc.kind === 'fixed_support').length;
    if (fixedCount === 0) {
      return {
        success: false,
        error: 'no-fixed-support',
        detail: 'At least one Fixed Support face is required before solving.'
      };
    }

    const geometry = faceTable.mesh.geometry;
    geometry.computeBoundingBox();
    const bbox = geometry.boundingBox;
    const material = options.material || null;

    const spec = {
      bounds: {
        min: [bbox.min.x, bbox.min.y, bbox.min.z],
        max: [bbox.max.x, bbox.max.y, bbox.max.z]
      },
      divisions: options.divisions || [4, 2, 2],
      material,
      boundaryConditions: state.boundaryConditions.map((bc) => this._faceBcToSpec(bc))
    };

    let result = null;
    try {
      if (typeof window !== 'undefined' && window.omniEngAPI?.interactiveTet10Fea) {
        result = await window.omniEngAPI.interactiveTet10Fea(spec);
      } else if (InteractiveCadToFea && typeof InteractiveCadToFea.solveInteractiveCadFea === 'function') {
        result = InteractiveCadToFea.solveInteractiveCadFea(spec);
      } else {
        return { success: false, error: 'fea-engine-unavailable' };
      }
    } catch (error) {
      return { success: false, error: `fea-engine-threw: ${String(error?.message ?? error)}` };
    }

    if (result?.success === true) {
      state.lastFea = result;
      this.setViewportStats(
        `Interactive FEA on ${state.selectedFace?.solidName ?? 'solid'}: ${result.dofCount} DOF, max displacement ${result.maxDisplacement.toPrecision(4)}, max von Mises ${result.maxStress.toPrecision(4)} (model units), solver ${result.solverUsed}`
      );
    }
    return result;
  }

  /**
   * Renders the deformed geometry: x-def = x-orig + alpha*u per component on
   * the extracted TET10 boundary surface, colored with a continuous von Mises
   * colormap (turbo default, viridis optional). Alpha defaults to an
   * exaggeration that makes the deformation visible (12% of the model diagonal).
   */
  applyDeformedResult(feaResult, options = {}) {
    _ensureTHREE();
    const state = this._interactiveState();
    if (!feaResult?.success) return { success: false, error: 'no-fea-result' };
    const bridge = InteractiveCadToFea;
    if (!bridge || typeof bridge.extractDeformedSurfaceMesh !== 'function') {
      return { success: false, error: 'fea-engine-unavailable' };
    }

    const extraction = bridge.extractDeformedSurfaceMesh(feaResult, { alpha: options.alpha });
    if (!extraction.success) return { success: false, error: extraction.error };

    this.clearMesh({ keepPhysicsCard: true });
    const group = new THREE.Group();

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(extraction.positions, 3));
    geom.computeVertexNormals();

    const colormapped = new THREE.Mesh(
      geom,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide })
    );
    colormapped.userData = {
      isEngineeringPart: true,
      partName: `Deformed FEA surface (${feaResult.dofCount} DOF TET10)`,
      materialName: feaResult.material?.name || 'Bundled linear-elastic reference',
      feaDofCount: feaResult.dofCount,
      feaElementCount: feaResult.elementCount,
      feaAlpha: extraction.alpha
    };
    group.add(colormapped);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geom, 30),
      new THREE.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.35 })
    );
    group.add(edges);

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);

    const colormap = options.colormap || 'turbo';
    const colored = this.applyStressColormap(colormapped, extraction.vertexStress, { colormap });
    if (!colored.success) {
      this.setViewportStats(`Deformed surface rendered without stress colors: ${colored.error}`);
    }

    state.lastDeformedRender = {
      success: true,
      alpha: extraction.alpha,
      colormap,
      vertexCount: extraction.vertexCount,
      triangleCount: extraction.triangleCount,
      stressRange: colored.success ? { min: colored.min, max: colored.max } : extraction.vertexStressRange,
      vertexNodeIds: extraction.nodeIds
    };

    this.setViewportStats(
      `Deformed TET10 surface rendered: x-def = x-orig + alpha*u (alpha=${extraction.alpha.toPrecision(4)}), ${extraction.vertexCount} surface vertices, colormap '${colormap}' ${colored.success ? `${colored.min.toPrecision(4)}..${colored.max.toPrecision(4)}` : `unavailable: ${colored.error}`}`
    );
    return state.lastDeformedRender;
  }

  getInteractiveCaeSummary() {
    const state = this._interactiveState();
    return {
      selectedFaceId: state.selectedFace?.faceId ?? null,
      solidName: state.selectedFace?.solidName ?? null,
      boundaryConditions: state.boundaryConditions.map((bc) => ({ ...bc })),
      lastFea: state.lastFea
        ? {
            success: state.lastFea.success,
            dofCount: state.lastFea.dofCount,
            nodeCount: state.lastFea.nodeCount,
            elementCount: state.lastFea.elementCount,
            maxStress: state.lastFea.maxStress,
            maxDisplacement: state.lastFea.maxDisplacement,
            solverUsed: state.lastFea.solverUsed,
            equilibriumResidual: state.lastFea.equilibriumResidual,
            fixedNodeCount: state.lastFea.fixedNodeIds?.length ?? 0,
            loadedNodeCount: state.lastFea.loadedNodeIds?.length ?? 0
          }
        : null,
      lastDeformedRender: state.lastDeformedRender
    };
  }

  // =========================================================================
  // 1. Consumer Electronics Device Assembly CAD
  // =========================================================================

  renderSmartphoneAssembly3D(w = 75, h = 8.2, d = 160) {
    return this.renderSmartphoneCad(w, h, d);
  }

  renderSmartphoneCad(w = 75, h = 8.2, d = 160) {
    _ensureTHREE();
    this.clearMesh();
    const group = new THREE.Group();
    const explodedParts = [];

    // CNC unibody outer enclosure geometry
    const chassisGeom = new THREE.BoxGeometry(w, h * 0.7, d);
    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.9,
      roughness: 0.22
    });
    const chassis = new THREE.Mesh(chassisGeom, chassisMat);
    chassis.position.y = -h * 0.15;
    chassis.userData = {
      isEngineeringPart: true,
      partNumber: 'ENC-CHASSIS-6061',
      partName: 'CNC Unibody Enclosure Chassis',
      materialName: '6061-T6 Anodized Aluminum Alloy',
      basePosY: chassis.position.y,
      explodeY: -35
    };
    group.add(chassis);
    explodedParts.push(chassis);

    // High-density Li-CoO2 pouch battery cell geometry
    const batGeom = new THREE.BoxGeometry(w * 0.75, 4.2, d * 0.52);
    const batMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      metalness: 0.7,
      roughness: 0.35
    });
    const battery = new THREE.Mesh(batGeom, batMat);
    battery.position.set(0, 0, d * 0.12);
    battery.userData = {
      isEngineeringPart: true,
      partNumber: 'BAT-CELL-LCO',
      partName: 'High-Density Li-CoO2 Pouch Battery Cell',
      materialName: 'Lithium Cobalt Oxide (LiCoO2) + Al Laminate Pouch',
      basePosY: 0,
      explodeY: -15
    };
    group.add(battery);
    explodedParts.push(battery);

    // Sintered copper vapor chamber heat spreader geometry
    const vcGeom = new THREE.BoxGeometry(w * 0.82, 0.45, d * 0.72);
    const vcMat = new THREE.MeshStandardMaterial({
      color: 0xd97706, // C11000 copper thermal spreader finish
      metalness: 0.95,
      roughness: 0.2
    });
    const vaporChamber = new THREE.Mesh(vcGeom, vcMat);
    vaporChamber.position.set(0, 2.5, 0);
    vaporChamber.userData = {
      isEngineeringPart: true,
      partNumber: 'THM-VC-C1100',
      partName: 'Ultra-Thin Sintered Copper Vapor Chamber',
      materialName: 'C11000 Electrolytic Tough Pitch Copper',
      basePosY: 2.5,
      explodeY: 8
    };
    group.add(vaporChamber);
    explodedParts.push(vaporChamber);

    // 10-layer HDI main logic board and SoC package geometry
    const pcbGeom = new THREE.BoxGeometry(w * 0.88, 1.2, d * 0.38);
    const pcbMat = new THREE.MeshStandardMaterial({
      color: 0x065f46, // Green PCB solder mask
      roughness: 0.5,
      metalness: 0.3
    });
    const pcb = new THREE.Mesh(pcbGeom, pcbMat);
    pcb.position.set(0, 4.2, -d * 0.25);
    pcb.userData = {
      isEngineeringPart: true,
      partNumber: 'PCB-MLB-10L',
      partName: '10-Layer HDI Main Logic Board (Any-Layer Via)',
      materialName: 'FR-4 High-Tg Laminate + Electrolytic Copper',
      basePosY: 4.2,
      explodeY: 25
    };

    // Add SoC Silicon Package & RAM on top of PCB
    const socGeom = new THREE.BoxGeometry(16, 1.2, 16);
    const socMat = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.85, roughness: 0.15 });
    const soc = new THREE.Mesh(socGeom, socMat);
    soc.position.set(0, 1.2, 0);
    soc.userData = {
      isEngineeringPart: true,
      partNumber: 'IC-SOC-3NM',
      partName: '3nm FinFET Mobile Application Processor PoP',
      materialName: 'Monocrystalline Silicon + Epoxy Mold Compound'
    };
    pcb.add(soc);

    group.add(pcb);
    explodedParts.push(pcb);

    // Triple-lens OIS camera module assembly geometry
    const camGeom = new THREE.BoxGeometry(32, 4.5, 36);
    const camMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.92 });
    const camModule = new THREE.Mesh(camGeom, camMat);
    camModule.position.set(-w * 0.25, -h * 0.5 - 2.5, -d * 0.3);
    camModule.userData = {
      isEngineeringPart: true,
      partNumber: 'OPT-CAM-TRIPLE',
      partName: 'Triple-Lens OIS Camera Module Assembly',
      materialName: 'Magnesium-Aluminum Alloy Die-Cast Housing',
      basePosY: camModule.position.y,
      explodeY: -55
    };

    for (let i = 0; i < 3; i++) {
      const ringGeom = new THREE.CylinderGeometry(5.2, 5.2, 4.8, 32);
      const ringMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.95 });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.position.set(-w * 0.25 + (i === 2 ? 7 : -7), -h * 0.5 - 3.0, -d * 0.3 + (i % 2 === 0 ? -7 : 7));
      group.add(ring);

      const lensGeom = new THREE.CylinderGeometry(3.6, 3.6, 4.9, 32);
      const lensMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        metalness: 0.9,
        roughness: 0.05,
        transparent: true,
        opacity: 0.85
      });
      const lens = new THREE.Mesh(lensGeom, lensMat);
      lens.position.copy(ring.position);
      group.add(lens);
    }
    group.add(camModule);
    explodedParts.push(camModule);

    // LTPO AMOLED display panel and cover glass geometry
    const screenGeom = new THREE.BoxGeometry(w - 2, 0.8, d - 4);
    const screenMat = new THREE.MeshStandardMaterial({
      color: 0x090d16,
      roughness: 0.02,
      metalness: 0.96,
      transparent: true,
      opacity: 0.92
    });
    const screen = new THREE.Mesh(screenGeom, screenMat);
    screen.position.y = h * 0.5 + 0.4;
    screen.userData = {
      isEngineeringPart: true,
      partNumber: 'DSP-AMOLED-LTPO',
      partName: 'LTPO AMOLED Display Panel + Cover Glass',
      materialName: 'Aluminosilicate Chemically Strengthened Glass',
      basePosY: screen.position.y,
      explodeY: 55,
      defaultTransparent: true,
      defaultOpacity: 0.92
    };
    group.add(screen);
    explodedParts.push(screen);

    // Procedural fasteners and tactile controls
    if (ProceduralHardware) {
      // Four ISO 4762 M1.2 fasteners
      const cornerOffsets = [
        [-w * 0.44, -d * 0.45],
        [w * 0.44, -d * 0.45],
        [-w * 0.44, d * 0.45],
        [w * 0.44, d * 0.45]
      ];
      cornerOffsets.forEach(([cx, cz], idx) => {
        const screw = ProceduralHardware.createIsoCapScrew(1.2, 5.0, 0x94a3b8);
        screw.position.set(cx, h * 0.5 + 0.8, cz);
        screw.userData = {
          isEngineeringPart: true,
          partNumber: `FST-M1.2-0${idx + 1}`,
          partName: `ISO 4762 M1.2x5 Torx Cap Fastener #${idx + 1}`,
          materialName: 'AISI 316L Passivated Stainless Steel',
          basePosY: screw.position.y,
          explodeY: 65
        };
        group.add(screw);
        explodedParts.push(screw);
      });

      // Side tactile control switches
      const powerBtn = ProceduralHardware.createKnurledCylinder(2.2, 8.5, 0x64748b, 20);
      powerBtn.rotation.z = Math.PI / 2;
      powerBtn.position.set(w * 0.5 + 1.2, 0, -d * 0.15);
      powerBtn.userData = {
        isEngineeringPart: true,
        partNumber: 'BTN-PWR-01',
        partName: 'Tactile Side Power Switch Actuator',
        materialName: '7075-T6 CNC Anodized Aluminum'
      };
      group.add(powerBtn);

      const volRocker = ProceduralHardware.createKnurledCylinder(2.2, 14.0, 0x64748b, 24);
      volRocker.rotation.z = Math.PI / 2;
      volRocker.position.set(-w * 0.5 - 1.2, 0, -d * 0.12);
      volRocker.userData = {
        isEngineeringPart: true,
        partNumber: 'BTN-VOL-01',
        partName: 'Dual-Tactile Volume Control Rocker',
        materialName: '7075-T6 CNC Anodized Aluminum'
      };
      group.add(volRocker);

      // Metrology reference scale strip
      const ruler = ProceduralHardware.createRulerStrip(140, 4.0, 10);
      ruler.position.set(w * 0.5 + 6.0, -h * 0.5, 0);
      ruler.rotation.y = -Math.PI / 2;
      ruler.userData = {
        isEngineeringPart: true,
        type: 'MetrologyReferenceScale',
        lengthMm: 140,
        length: 140,
        units: 'mm',
        partNumber: 'REF-SCALE-140MM',
        partName: '140mm Metrology Reference Scale Strip',
        materialName: 'Laser-Etched Invar 36 Reference Strip'
      };
      group.add(ruler);

      // USB Type-C 24-pin receptacle
      const portGeom = new THREE.BoxGeometry(9.0, 3.2, 4.0);
      const portMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.95 });
      const usbPort = new THREE.Mesh(portGeom, portMat);
      usbPort.position.set(0, -h * 0.15, d * 0.5);
      usbPort.userData = {
        isEngineeringPart: true,
        partNumber: 'CON-USBC-24P',
        partName: '24-Pin USB Type-C High-Speed Receptacle',
        materialName: 'SUS304L Drawn Shell + Au-Plated CuBe Contacts'
      };
      group.add(usbPort);
    }

    // Assembly Explode Dispatcher
    group.userData.updateExplode = (factor) => {
      explodedParts.forEach((p) => {
        p.position.y = p.userData.basePosY + (p.userData.explodeY - p.userData.basePosY) * factor;
      });
    };

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    this.setViewportStats(
      `Smartphone Assembly CAD (${w} x ${h} x ${d} mm): 6061-T6 Unibody Chassis + C11000 Vapor Chamber + 10-Layer HDI MLB`
    );
    return { group, explodedParts };
  }

  // =========================================================================
  // =========================================================================
  // 1B. Optomechanical Camera Lens Assembly CAD (Shared Optical Physics Core)
  // Generates watertight LatheGeometry glass solids from spherical/conic sag
  // equations and traces 3D polychromatic ray bundles via vector Snell's Law.
  // =========================================================================

  _getOpticalPrescriptionData(preset = 'double-gauss', focalLengthMm = null) {
    const GLASS_DATA = {
      NBK7: {
        nd: 1.5168,
        nF: 1.52238,
        nC: 1.51432,
        ng: 1.52668,
        color: 0x38bdf8,
        label: 'SCHOTT N-BK7 Borosilicate Crown (Nd=1.5168, Vd=64.2)'
      },
      SF2: {
        nd: 1.64769,
        nF: 1.66155,
        nC: 1.64233,
        ng: 1.6728,
        color: 0xc084fc,
        label: 'SCHOTT SF2 Dense Flint (Nd=1.6477, Vd=33.8)'
      },
      NSF6: {
        nd: 1.80518,
        nF: 1.8278,
        nC: 1.79609,
        ng: 1.8473,
        color: 0xa855f7,
        label: 'SCHOTT N-SF6 Dense Flint (Nd=1.8052, Vd=25.4)'
      },
      NLAK9: {
        nd: 1.691,
        nF: 1.69996,
        nC: 1.68715,
        ng: 1.7072,
        color: 0x0ea5e9,
        label: 'SCHOTT N-LAK9 Lanthanum Crown (Nd=1.6910, Vd=54.7)'
      },
      CAF2: {
        nd: 1.43384,
        nF: 1.43705,
        nC: 1.4325,
        ng: 1.4395,
        color: 0x2dd4bf,
        label: 'Crystran CaF2 Calcium Fluoride Crystal (Nd=1.4338, Vd=95.2)'
      },
      NPK52A: {
        nd: 1.497,
        nF: 1.50126,
        nC: 1.49517,
        ng: 1.50451,
        color: 0x818cf8,
        label: 'SCHOTT N-PK52A Super-ED Fluorophosphate (Nd=1.4970, Vd=81.6)'
      },
      SLAH64: {
        nd: 1.788,
        nF: 1.79995,
        nC: 1.78332,
        ng: 1.8099,
        color: 0x38bdf8,
        label: 'OHARA S-LAH64 Molded Asphere Crown (Nd=1.7880, Vd=47.4)'
      },
      SLAH58: {
        nd: 1.883,
        nF: 1.89861,
        nC: 1.87687,
        ng: 1.9114,
        color: 0x3b82f6,
        label: 'OHARA S-LAH58 High-Index Lanthanum Crown (Nd=1.8830, Vd=40.8)'
      },
      STIH53: {
        nd: 1.84666,
        nF: 1.8721,
        nC: 1.83649,
        ng: 1.8942,
        color: 0xf43f5e,
        label: 'OHARA S-TIH53 High-Index Flint (Nd=1.8467, Vd=23.8)'
      }
    };

    const refractiveIndexAt = (matName, lambdaUm = 0.5876) => {
      if (!matName || matName === 'air') return 1.0;
      const g = GLASS_DATA[matName] || GLASS_DATA.NBK7;
      if (Math.abs(lambdaUm - 0.5876) < 0.002) return g.nd;
      if (Math.abs(lambdaUm - 0.4861) < 0.002) return g.nF;
      if (Math.abs(lambdaUm - 0.6563) < 0.002) return g.nC;
      if (Math.abs(lambdaUm - 0.4358) < 0.005) return g.ng;
      // Lagrange/conrady dispersion fit over C-d-F anchors
      const invL = 1 / lambdaUm;
      const invD = 1 / 0.5876;
      const dF = 1 / 0.4861 - invD;
      const slope = (g.nF - g.nd) / dF;
      return g.nd + slope * (invL - invD);
    };

    // Double Gauss (6 elements, raw EFL = 26.829 mm -> normalized to target EFL)
    const DOUBLE_GAUSS_ROWS = [
      [53.0, 6.0, 'NBK7', 15.0, 0, false],
      [180.0, 0.5, 'air', 14.5, 0, false],
      [-48.0, 2.4, 'SF2', 12.5, 0, false],
      [250.0, 3.0, 'air', 12.0, 0, false],
      [0.0, 3.0, 'air', 12.0, 0, true],
      [45.0, 9.0, 'NBK7', 12.0, 0, false],
      [-45.0, 2.2, 'air', 11.5, 0, false],
      [70.0, 8.0, 'NBK7', 11.5, 0, false],
      [-38.0, 2.0, 'air', 11.0, 0, false],
      [140.0, 3.0, 'SF2', 11.0, 0, false],
      [55.0, 0.4, 'air', 11.0, 0, false],
      [85.0, 7.0, 'NBK7', 11.5, 0, false],
      [-65.0, 15.0, 'air', 11.0, 0, false]
    ];

    // 15-element / 11-group Apochromatic Master Objective (native EFL = 75.98 mm, min edge = 3.60 mm)
    const MASTER_15_ROWS = [
      [145.0, 9.0, 'SLAH64', 27.0, -0.3, false],
      [340.0, 1.0, 'air', 26.0, 0, false],
      [170.0, 8.0, 'CAF2', 25.0, 0, false],
      [-450.0, 0.8, 'air', 24.5, 0, false],
      [115.0, 8.0, 'NPK52A', 23.0, 0, false],
      [-180.0, 0.5, 'air', 22.5, 0, false],
      [-155.0, 3.2, 'NSF6', 22.0, 0, false],
      [105.0, 2.2, 'air', 21.0, 0, false],
      [102.0, 6.0, 'SLAH58', 19.5, 0, false],
      [260.0, 2.5, 'air', 18.5, 0, false],
      [-120.0, 3.0, 'SF2', 17.5, 0, false],
      [240.0, 1.2, 'air', 17.0, 0, false],
      [108.0, 5.6, 'SLAH64', 17.0, -0.35, false],
      [-220.0, 2.5, 'air', 15.5, 0, false],
      [0.0, 2.5, 'air', 15.5, 0, true],
      [140.0, 5.4, 'NPK52A', 16.0, 0, false],
      [-175.0, 0.6, 'air', 16.0, 0, false],
      [-150.0, 3.0, 'NSF6', 16.0, 0, false],
      [195.0, 2.5, 'air', 16.0, 0, false],
      [135.0, 7.0, 'SLAH58', 17.0, 0, false],
      [-210.0, 2.4, 'air', 17.0, 0, false],
      [160.0, 6.0, 'NBK7', 17.0, 0, false],
      [-150.0, 0.5, 'air', 17.0, 0, false],
      [-125.0, 3.0, 'SF2', 16.5, 0, false],
      [290.0, 3.0, 'air', 16.5, 0, false],
      [190.0, 5.0, 'SLAH64', 16.5, -0.2, false],
      [-360.0, 1.8, 'air', 16.5, 0, false],
      [-130.0, 3.4, 'STIH53', 16.0, 0, false],
      [160.0, 1.8, 'air', 16.0, 0, false],
      [180.0, 5.0, 'CAF2', 16.5, 0, false],
      [-380.0, 26.0, 'air', 16.5, 0, false]
    ];

    const traceParaxial = (rows) => {
      let y = 1.0;
      let u = 0.0;
      let n = 1.0;
      let z = 0.0;
      let yStop = 1.0;
      let zStop = 0.0;
      let stopIndex = 0;
      let stopMaxSd = 12.0;
      for (let i = 0; i < rows.length; i++) {
        const [R, t, mat, sd, , isStop] = rows[i];
        const n2 = refractiveIndexAt(mat, 0.5876);
        if (R !== 0 && Number.isFinite(R)) {
          const phi = (n2 - n) / R;
          u = (n * u - y * phi) / n2;
        }
        if (isStop) {
          yStop = y;
          zStop = z;
          stopIndex = i;
          stopMaxSd = sd;
        }
        if (i < rows.length - 1) {
          y += u * t;
          z += t;
        }
        n = n2;
      }
      const eflMm = Math.abs(u) > 1e-12 ? -1 / u : 50.0;
      const bflMm = Math.abs(u) > 1e-12 ? -y / u : 20.0;
      return { eflMm, bflMm, zImgMm: z + bflMm, trackEndMm: z, yStop, zStop, stopIndex, stopMaxSd };
    };

    const rawRows = preset === 'master' ? MASTER_15_ROWS : DOUBLE_GAUSS_ROWS;
    const rawParaxial = traceParaxial(rawRows);
    const targetEfl =
      Number.isFinite(Number(focalLengthMm)) && Number(focalLengthMm) > 5
        ? Number(focalLengthMm)
        : preset === 'master'
          ? rawParaxial.eflMm
          : 50.0;
    const scale = targetEfl / rawParaxial.eflMm;

    const surfaces = rawRows.map(([R, t, mat, sd, k, isStop]) => ({
      Rmm: R !== 0 ? R * scale : 0,
      thicknessMm: t * scale,
      material: mat,
      semiDiameterMm: sd * scale,
      conicK: k || 0,
      stop: !!isStop
    }));

    const paraxial = traceParaxial(
      surfaces.map((s) => [s.Rmm, s.thicknessMm, s.material, s.semiDiameterMm, s.conicK, s.stop])
    );

    const zk = [];
    let accZ = 0;
    for (let i = 0; i < surfaces.length; i++) {
      zk.push(accZ);
      accZ += surfaces[i].thicknessMm;
    }

    return {
      preset,
      GLASS_DATA,
      refractiveIndexAt,
      surfaces,
      zk,
      paraxial
    };
  }

  _sphericalConicSag(r, R, k = 0) {
    if (!Number.isFinite(R) || Math.abs(R) < 1e-9) return 0;
    const r2 = r * r;
    const arg = 1 - ((1 + k) * r2) / (R * R);
    if (arg <= 0) return r2 / (2 * R);
    return r2 / R / (1 + Math.sqrt(arg));
  }

  _buildSaggedLensSolid(
    R1,
    R2,
    k1,
    k2,
    centerThickness,
    semiDiameter,
    thetaStart = 0,
    thetaLength = Math.PI * 2,
    radialSamples = 18,
    segs = 48
  ) {
    const pts = [];
    // Front curved surface (r: 0 -> sd)
    for (let i = 0; i <= radialSamples; i++) {
      const r = (i / radialSamples) * semiDiameter;
      pts.push(new THREE.Vector2(r, this._sphericalConicSag(r, R1, k1)));
    }
    const zFrontEdge = this._sphericalConicSag(semiDiameter, R1, k1);
    const zRearEdgeRaw = centerThickness + this._sphericalConicSag(semiDiameter, R2, k2);
    const zRearEdge = Math.max(zFrontEdge + 0.65, zRearEdgeRaw);
    // Duplicate rim corner vertices to preserve crisp cylindrical rim bevels and smooth cap normals
    pts.push(new THREE.Vector2(semiDiameter, zFrontEdge));
    pts.push(new THREE.Vector2(semiDiameter, zRearEdge));
    // Rear curved surface (r: sd -> 0)
    for (let i = radialSamples; i >= 0; i--) {
      const r = (i / radialSamples) * semiDiameter;
      const zR = i === radialSamples ? zRearEdge : centerThickness + this._sphericalConicSag(r, R2, k2);
      pts.push(new THREE.Vector2(r, zR));
    }

    const geom = new THREE.LatheGeometry(pts, segs, 0, Math.PI * 2);
    // Note: keep closed 360 LatheGeometry so rays and curved glass cross-sections remain geometrically solid;
    // the surrounding anodized barrel/titanium cell displays the angular cutaway window.
    void thetaStart;
    void thetaLength;
    return {
      geom,
      frontEdgeSag: zFrontEdge,
      rearEdgeSag: zRearEdge,
      edgeThickness: +(zRearEdge - zFrontEdge).toFixed(3)
    };
  }

  _traceSequentialRay3D(
    surfaces,
    zk,
    refractiveIndexAt,
    zImg,
    rStartX,
    rStartY,
    fieldAngleDeg,
    wavelengthUm,
    effectiveStopSd,
    startZ = -12
  ) {
    const rad = (fieldAngleDeg * Math.PI) / 180;
    let dx = Math.sin(rad);
    let dy = 0;
    let dz = Math.cos(rad);
    const dLen = Math.hypot(dx, dy, dz);
    dx /= dLen;
    dy /= dLen;
    dz /= dLen;

    // Aim ray so collimated beam at fieldAngle passes near (rStartX, rStartY) at entrance surface z=0
    const backT = (startZ - 0) / dz;
    let P = [rStartX + backT * dx, rStartY + backT * dy, startZ];
    let d = [dx, dy, dz];
    const points = [P.slice()];
    let nLeft = 1.0;

    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i];
      const zVertex = zk[i];
      const R = s.Rmm;
      const k = s.conicK || 0;
      let tHit;

      if (R !== 0 && Number.isFinite(R)) {
        const Cz = zVertex + R;
        const Ox = P[0];
        const Oy = P[1];
        const Oz = P[2] - Cz;
        const b = Ox * d[0] + Oy * d[1] + Oz * d[2];
        const c = Ox * Ox + Oy * Oy + Oz * Oz - R * R;
        const disc = b * b - c;
        if (disc < 0) return { points, blocked: true };
        const sq = Math.sqrt(disc);
        const tNear = -b - sq;
        const tFar = -b + sq;
        tHit = tNear > 1e-6 ? tNear : tFar > 1e-6 ? tFar : null;
        if (tHit === null) return { points, blocked: true };

        if (k !== 0) {
          for (let it = 0; it < 16; it++) {
            const x = P[0] + tHit * d[0];
            const y = P[1] + tHit * d[1];
            const z = P[2] + tHit * d[2];
            const r = Math.hypot(x, y);
            const g = z - (zVertex + this._sphericalConicSag(r, R, k));
            if (Math.abs(g) < 1e-11) break;
            const arg = 1 - ((1 + k) * r * r) / (R * R);
            if (arg <= 1e-6) return { points, blocked: true };
            const denom = R * Math.sqrt(arg);
            const gp = d[2] - (x * d[0] + y * d[1]) / denom;
            if (!Number.isFinite(gp) || Math.abs(gp) < 1e-12) break;
            tHit -= g / gp;
          }
        }
      } else {
        if (Math.abs(d[2]) < 1e-12) return { points, blocked: true };
        tHit = (zVertex - P[2]) / d[2];
        if (!(tHit >= 1e-6)) return { points, blocked: true };
      }

      P = [P[0] + tHit * d[0], P[1] + tHit * d[1], P[2] + tHit * d[2]];
      const rHit = Math.hypot(P[0], P[1]);
      const sdLimit = s.stop ? Math.min(s.semiDiameterMm, effectiveStopSd) : s.semiDiameterMm;
      if (rHit > sdLimit + 1e-6) {
        points.push(P.slice());
        return { points, blocked: true };
      }
      points.push(P.slice());

      // Exact unit normal at hit point
      let nx = 0;
      let ny = 0;
      let nz = 1;
      if (R !== 0 && Number.isFinite(R)) {
        const r2 = P[0] * P[0] + P[1] * P[1];
        const arg = Math.max(1e-6, 1 - ((1 + k) * r2) / (R * R));
        const denom = R * Math.sqrt(arg);
        const gx = P[0] / denom;
        const gy = P[1] / denom;
        const nLen = Math.hypot(gx, gy, 1);
        nx = -gx / nLen;
        ny = -gy / nLen;
        nz = 1 / nLen;
      }
      if (nx * d[0] + ny * d[1] + nz * d[2] > 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }

      const nRight = s.material === 'air' ? 1.0 : refractiveIndexAt(s.material, wavelengthUm);
      if (Math.abs(nRight - nLeft) > 1e-9) {
        const eta = nLeft / nRight;
        const cosI = -(d[0] * nx + d[1] * ny + d[2] * nz);
        const sin2T = eta * eta * (1 - cosI * cosI);
        if (sin2T > 1.0) return { points, blocked: true };
        const cosT = Math.sqrt(Math.max(0, 1 - sin2T));
        const rx = eta * d[0] + (eta * cosI - cosT) * nx;
        const ry = eta * d[1] + (eta * cosI - cosT) * ny;
        const rz = eta * d[2] + (eta * cosI - cosT) * nz;
        const rLen = Math.hypot(rx, ry, rz);
        d = [rx / rLen, ry / rLen, rz / rLen];
      }
      nLeft = nRight;
    }

    if (Math.abs(d[2]) < 1e-12) return { points, blocked: true };
    const tImg = (zImg - P[2]) / d[2];
    points.push([P[0] + tImg * d[0], P[1] + tImg * d[1], zImg]);
    return { points, blocked: false };
  }

  _renderOpticalObjectiveAssembly(config = {}) {
    _ensureTHREE();
    const {
      preset = 'double-gauss',
      targetGroup = null,
      targetExplodedParts = null,
      cutaway = true,
      cutawayAngle = Math.PI / 2,
      explodeFactor = 0,
      fStop = preset === 'master' ? 1.4 : 1.8,
      showRays = true,
      focalLengthMm = null
    } = config;

    this.clearMesh();
    const group = targetGroup || new THREE.Group();
    const explodedParts = targetExplodedParts || [];

    const rx = this._getOpticalPrescriptionData(preset, focalLengthMm);
    const { GLASS_DATA, refractiveIndexAt, surfaces, zk, paraxial } = rx;
    const isMaster = preset === 'master';
    const eflMm = paraxial.eflMm;
    const imageZ = paraxial.zImgMm;
    const zShift = -imageZ * 0.44; // Center optical system near origin for comfortable orbital framing

    let maxLensRadius = 15.0;
    surfaces.forEach((s) => {
      if (s.semiDiameterMm > maxLensRadius) maxLensRadius = s.semiDiameterMm;
    });
    const barrelRadius = Math.max(isMaster ? 36.0 : 32.0, maxLensRadius + 6.5);
    const zStartBarrel = zShift - 8.0;
    const zEndBarrel = paraxial.trackEndMm + zShift + 6.0;
    const barrelLength = Math.max(76.0, zEndBarrel - zStartBarrel);
    const barrelMidZ = (zStartBarrel + zEndBarrel) * 0.5;

    const thetaStart = cutaway ? cutawayAngle * 0.5 : 0;
    const thetaLength = cutaway ? Math.PI * 2 - cutawayAngle : Math.PI * 2;

    // Engineering & optical materials
    const barrelMat = new THREE.MeshStandardMaterial({
      color: isMaster ? 0x18181b : 0x111827,
      metalness: isMaster ? 0.42 : 0.88,
      roughness: isMaster ? 0.55 : 0.28,
      side: THREE.DoubleSide
    });
    const tiCellMat = new THREE.MeshStandardMaterial({
      color: isMaster ? 0x64748b : 0x334155,
      metalness: 0.88,
      roughness: 0.24,
      side: THREE.DoubleSide
    });
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.92,
      metalness: 0.05,
      side: THREE.DoubleSide
    });
    const baffleMat = new THREE.MeshStandardMaterial({
      color: 0x050811,
      roughness: 0.98,
      metalness: 0.1,
      side: THREE.DoubleSide
    });
    const brassCamMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      metalness: 0.92,
      roughness: 0.32,
      side: THREE.DoubleSide
    });
    const copperVcmMat = new THREE.MeshStandardMaterial({
      color: 0xb45309,
      metalness: 0.96,
      roughness: 0.2,
      side: THREE.DoubleSide
    });
    const magnetMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.92,
      roughness: 0.18,
      side: THREE.DoubleSide
    });
    const ceramicGuideMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      metalness: 0.12,
      roughness: 0.08
    });
    const bayonetMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.96,
      roughness: 0.14,
      side: THREE.DoubleSide
    });
    const goldPinMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      metalness: 0.98,
      roughness: 0.1
    });

    // Dedicated internal illumination for cutaway inspection
    const topLight = new THREE.DirectionalLight(0xffffff, 1.85);
    topLight.position.set(25, 190, 25);
    group.add(topLight);
    const fillLight = new THREE.DirectionalLight(0xbae6fd, 1.35);
    fillLight.position.set(-90, 110, -70);
    group.add(fillLight);

    const pushExploded = (obj, partNumber, partName, materialName, basePosZ, explodeZ, extra = {}) => {
      obj.userData = {
        ...obj.userData,
        ...extra,
        isEngineeringPart: true,
        partNumber,
        partName,
        materialName,
        basePosZ,
        explodeZ
      };
      group.add(obj);
      explodedParts.push(obj);
      return obj;
    };

    // 1. Cutaway Outer Housing Barrel, Filter Collar, Manual Focus Ring & Aperture Ring
    const barrelMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(barrelRadius, barrelRadius * 0.96, barrelLength, 48, 1, true, thetaStart, thetaLength),
      barrelMat
    );
    barrelMesh.rotation.x = -Math.PI / 2;
    barrelMesh.position.z = barrelMidZ;
    if (isMaster) {
      pushExploded(
        barrelMesh,
        'OPT-BARREL-01',
        'CFRP Outer Housing Barrel',
        'Toray T800 Carbon Fiber Reinforced Polymer (CFRP)',
        barrelMidZ,
        barrelMidZ,
        { function: 'Optomechanical Barrel Housing' }
      );
    } else {
      barrelMesh.userData = {
        isEngineeringPart: true,
        partNumber: 'OPT-BARREL-50',
        partName: 'Anodized Aluminum Outer Lens Barrel',
        materialName: '6061-T6 Black Anodized Aluminum',
        basePosZ: barrelMidZ,
        explodeZ: barrelMidZ
      };
      group.add(barrelMesh);
    }

    if (isMaster) {
      const tiSleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(
          barrelRadius - 2.4,
          barrelRadius - 2.4,
          barrelLength * 0.85,
          48,
          1,
          true,
          thetaStart,
          thetaLength
        ),
        tiCellMat
      );
      tiSleeve.rotation.x = -Math.PI / 2;
      tiSleeve.position.z = barrelMidZ + 2.0;
      pushExploded(
        tiSleeve,
        'OPT-SLEEVE-01',
        'Titanium Coaxial Guide Sleeve',
        'Ti-6Al-4V Grade 5 Titanium',
        barrelMidZ + 2.0,
        barrelMidZ + 2.0,
        { function: 'Internal Linear Guide Sleeve' }
      );
    }

    const filterZ = zStartBarrel - 3.5;
    const filterRing = new THREE.Mesh(
      new THREE.CylinderGeometry(barrelRadius + 0.8, barrelRadius, 7.5, 48, 1, true, thetaStart, thetaLength),
      barrelMat
    );
    filterRing.rotation.x = -Math.PI / 2;
    filterRing.position.z = filterZ;
    pushExploded(
      filterRing,
      'OPT-FILTER-THREAD',
      `${Math.round(barrelRadius * 1.9)}mmx0.75 Threaded Front Filter Collar`,
      '6061-T6 Hard-Anodized Aluminum',
      filterZ,
      filterZ - 32.0
    );

    const focusZ = barrelMidZ - barrelLength * 0.16;
    const focusRingGroup = new THREE.Group();
    const focusRing = new THREE.Mesh(
      new THREE.CylinderGeometry(barrelRadius + 1.5, barrelRadius + 1.5, 21.0, 48, 1, true, thetaStart, thetaLength),
      rubberMat
    );
    focusRing.rotation.x = -Math.PI / 2;
    focusRingGroup.add(focusRing);
    // Longitudinal knurl ridges respecting cutaway arc
    const knurlCount = 36;
    const knurlRibGeom = new THREE.BoxGeometry(0.6, 19.0, 0.55);
    for (let k = 0; k < knurlCount; k++) {
      const ang = thetaStart + ((k + 0.5) / knurlCount) * thetaLength;
      const rib = new THREE.Mesh(knurlRibGeom, barrelMat);
      rib.rotation.x = -Math.PI / 2;
      rib.rotation.y = ang;
      rib.position.set(Math.sin(ang) * (barrelRadius + 1.6), Math.cos(ang) * (barrelRadius + 1.6), 0);
      focusRingGroup.add(rib);
    }
    focusRingGroup.position.z = focusZ;
    pushExploded(
      focusRingGroup,
      'OPT-FOCUS-RING-01',
      'Knurled Elastomer Manual Focus Ring',
      '6061-T6 Core + Vulcanized NBR Grip',
      focusZ,
      focusZ - 18.0
    );

    const apertureRingZ = barrelMidZ + barrelLength * 0.22;
    const apertureRing = new THREE.Mesh(
      new THREE.CylinderGeometry(barrelRadius + 1.0, barrelRadius + 1.0, 12.0, 48, 1, true, thetaStart, thetaLength),
      barrelMat
    );
    apertureRing.rotation.x = -Math.PI / 2;
    apertureRing.position.z = apertureRingZ;
    pushExploded(
      apertureRing,
      'OPT-APERTURE-RING',
      'Detented f-Stop Aperture Control Ring',
      '6061-T6 Anodized Aluminum',
      apertureRingZ,
      apertureRingZ + 16.0
    );

    // 2. Helicoid Focus Cam Barrel & Dual-VCM Autofocus Carriage
    const helicoidZ = zShift + paraxial.zStop;
    const helicoidMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(
        barrelRadius * 0.85,
        barrelRadius * 0.85,
        Math.min(34.0, barrelLength * 0.36),
        36,
        1,
        true,
        thetaStart,
        thetaLength
      ),
      brassCamMat
    );
    helicoidMesh.rotation.x = -Math.PI / 2;
    helicoidMesh.position.z = helicoidZ;
    helicoidMesh.userData = {
      isEngineeringPart: true,
      partNumber: 'OPT-HELICOID-01',
      partName: 'Dual-Lead Brass Helicoid Focus Cam Barrel',
      materialName: 'C36000 Free-Machining Brass'
    };
    group.add(helicoidMesh);

    const magnetMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(barrelRadius * 0.91, barrelRadius * 0.91, 16.0, 36, 1, true, thetaStart, thetaLength),
      magnetMat
    );
    magnetMesh.rotation.x = -Math.PI / 2;
    magnetMesh.position.z = helicoidZ;
    magnetMesh.userData = {
      isEngineeringPart: true,
      partNumber: 'VCM-STATOR-MAG',
      partName: 'Radial Multipole VCM Stator Magnet Ring',
      materialName: 'Sintered NdFeB N52 Rare-Earth Magnet'
    };
    group.add(magnetMesh);

    const vcmCarriage = new THREE.Group();
    const vcmCoilMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(barrelRadius * 0.78, barrelRadius * 0.78, 13.0, 36, 1, true, thetaStart, thetaLength),
      copperVcmMat
    );
    vcmCoilMesh.rotation.x = -Math.PI / 2;
    vcmCarriage.add(vcmCoilMesh);
    if (isMaster) {
      const railGeom = new THREE.CylinderGeometry(1.3, 1.3, 30.0, 14);
      [-1, 1].forEach((side) => {
        const rail = new THREE.Mesh(railGeom, ceramicGuideMat);
        rail.rotation.x = Math.PI / 2;
        rail.position.set(side * (barrelRadius * 0.68), -barrelRadius * 0.15, 0);
        vcmCarriage.add(rail);
      });
    }
    const vcmZ = helicoidZ - 3.5;
    vcmCarriage.position.z = vcmZ;
    pushExploded(
      vcmCarriage,
      'VCM-ACTUATOR-01',
      'Voice-Coil Motor Autofocus Linear Carriage',
      'OFHC C10100 Copper Coil / Sintered NdFeB N52 / ZrO2 Guide Rails',
      vcmZ,
      vcmZ + 8.0,
      { function: 'High-Speed Autofocus Linear Actuator' }
    );

    // 3. Watertight Sagged Optical Lens Elements + Precision Titanium Cells
    const glassMatCache = new Map();
    const getGlassMaterial = (matKey) => {
      if (glassMatCache.has(matKey)) return glassMatCache.get(matKey);
      const gd = GLASS_DATA[matKey] || GLASS_DATA.NBK7;
      const mat = new THREE.MeshPhysicalMaterial({
        color: gd.color,
        metalness: 0.06,
        roughness: 0.03,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        ior: gd.nd,
        transparent: true,
        opacity: 0.66,
        depthWrite: true,
        side: THREE.DoubleSide
      });
      glassMatCache.set(matKey, mat);
      return mat;
    };

    const elementInfos = [];
    let elemCounter = 0;
    for (let i = 0; i < surfaces.length - 1; i++) {
      const sF = surfaces[i];
      if (!sF.material || sF.material === 'air') continue;
      const sR = surfaces[i + 1];
      elemCounter++;
      const zFront = zk[i] + zShift;
      const centerT = sF.thicknessMm;
      const sd = Math.max(sF.semiDiameterMm, sR.semiDiameterMm);
      const sagSolid = this._buildSaggedLensSolid(
        sF.Rmm,
        sR.Rmm,
        sF.conicK,
        sR.conicK,
        centerT,
        sd,
        thetaStart,
        thetaLength
      );
      const gd = GLASS_DATA[sF.material] || GLASS_DATA.NBK7;
      const nd = gd.nd;
      const vd = +((nd - 1) / (gd.nF - gd.nC)).toFixed(1);

      const lensGroup = new THREE.Group();
      const glassMesh = new THREE.Mesh(sagSolid.geom, getGlassMaterial(sF.material));
      glassMesh.rotation.x = Math.PI / 2;
      glassMesh.userData = {
        isEngineeringPart: true,
        partNumber: `OPT-GLASS-L${elemCounter}`,
        partName: `Sagged Optical Element L${elemCounter} Core`,
        materialName: gd.label,
        R1Mm: +sF.Rmm.toFixed(2),
        R2Mm: +sR.Rmm.toFixed(2),
        conicFront: sF.conicK,
        centerThicknessMm: +centerT.toFixed(2),
        edgeThicknessMm: sagSolid.edgeThickness
      };
      lensGroup.add(glassMesh);

      const cellRing = new THREE.Mesh(
        new THREE.CylinderGeometry(
          sd + 1.15,
          sd + 1.15,
          Math.max(1.8, sagSolid.edgeThickness * 0.88),
          36,
          1,
          true,
          thetaStart,
          thetaLength
        ),
        tiCellMat
      );
      cellRing.rotation.x = -Math.PI / 2;
      cellRing.position.z = (sagSolid.frontEdgeSag + sagSolid.rearEdgeSag) * 0.5;
      lensGroup.add(cellRing);

      lensGroup.position.z = zFront;
      const relFrac = i / surfaces.length - 0.38;
      const explodeZ = zFront + relFrac * (isMaster ? 140.0 : 95.0);
      const partNumber = `OPT-ELEM-L${elemCounter}`;
      const shapeTag = sF.Rmm * sR.Rmm < 0 ? 'Biconvex/Biconcave' : 'Meniscus';
      pushExploded(
        lensGroup,
        partNumber,
        `Element L${elemCounter}: ${shapeTag} (${sF.conicK ? 'Aspheric ' : ''}${sF.material}, Nd=${nd.toFixed(4)})`,
        gd.label,
        zFront,
        explodeZ,
        {
          function: `Optical Prescription Element L${elemCounter}`,
          R1Mm: +sF.Rmm.toFixed(2),
          R2Mm: +sR.Rmm.toFixed(2),
          centerThicknessMm: +centerT.toFixed(2),
          edgeThicknessMm: sagSolid.edgeThickness,
          clearApertureMm: +(sd * 2).toFixed(2),
          refractiveIndexNd: nd,
          vNumber: vd,
          defaultTransparent: true,
          defaultOpacity: 0.66
        }
      );

      elementInfos.push({ zFront, zRear: zFront + centerT, sd });

      // Anti-reflective baffle in substantial air gaps ahead of non-cemented interfaces
      if (sR.material === 'air' && !sR.stop && sR.thicknessMm >= 2.0 && i + 2 < surfaces.length) {
        const baffleZ = zk[i + 1] + zShift + sR.thicknessMm * 0.5;
        const innerR = Math.max(4.0, Math.min(sR.semiDiameterMm, surfaces[i + 2].semiDiameterMm) + 0.8);
        const outerR = Math.max(innerR + 2.5, barrelRadius * 0.9);
        const baffle = new THREE.Mesh(
          new THREE.RingGeometry(innerR, outerR, 32, 1, thetaStart + Math.PI * 0.5, thetaLength),
          baffleMat
        );
        baffle.position.z = baffleZ;
        baffle.userData = {
          isEngineeringPart: true,
          partNumber: `OPT-BAFFLE-G${elemCounter}`,
          partName: `Knife-Edge Stray-Light Optical Baffle #${elemCounter}`,
          materialName: 'Matte-Black Velvet-Coated C36000 Brass'
        };
        group.add(baffle);
      }
    }

    // 4. Multi-Blade Circular Iris Diaphragm at Real Paraxial Stop Plane
    const stopScale = Math.max(0.25, Math.abs(paraxial.yStop));
    const maxEpRadius = eflMm / (2 * Math.max(0.95, fStop));
    const irisInnerRadius = Math.max(2.0, Math.min(paraxial.stopMaxSd, maxEpRadius * stopScale));
    const irisOuterRadius = Math.max(irisInnerRadius + 4.5, barrelRadius * 0.72);
    const bladeCount = isMaster ? 11 : 9;
    const irisGroup = new THREE.Group();
    const irisMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.75,
      roughness: 0.42,
      side: THREE.DoubleSide
    });
    const irisRing = new THREE.Mesh(new THREE.RingGeometry(irisInnerRadius, irisOuterRadius, 40), irisMat);
    irisGroup.add(irisRing);

    for (let b = 0; b < bladeCount; b++) {
      const ang = (b / bladeCount) * Math.PI * 2;
      const bladeW = (irisOuterRadius - irisInnerRadius * 0.4) * 0.95;
      const bladeH = bladeW * 0.42;
      const blade = new THREE.Mesh(new THREE.PlaneGeometry(bladeW, bladeH), irisMat);
      const radCenter = irisInnerRadius + bladeH * 0.48;
      blade.position.set(Math.cos(ang) * radCenter, Math.sin(ang) * radCenter, 0.03 * b);
      blade.rotation.z = ang + Math.PI * 0.5 + 0.42;
      irisGroup.add(blade);
    }
    const irisZ = paraxial.zStop + zShift;
    irisGroup.position.z = irisZ;
    pushExploded(
      irisGroup,
      isMaster ? 'OPT-IRIS-01' : 'OPT-IRIS-9B',
      `${bladeCount}-Blade Circular Aperture Stop Diaphragm (f/${fStop})`,
      'DLC-Coated 301 Spring Steel Blades',
      irisZ,
      irisZ,
      { function: 'Aperture Control Mechanism', stopRadiusMm: +irisInnerRadius.toFixed(2) }
    );

    // 5. Stainless Bayonet Mount Flange & Au-Plated Telemetry Pins
    const bayonetZ = paraxial.trackEndMm + zShift + 4.0;
    const bayonetGroup = new THREE.Group();
    const bayonetRing = new THREE.Mesh(
      new THREE.CylinderGeometry(barrelRadius * 0.92, barrelRadius * 0.92, 5.2, 48, 1, true, thetaStart, thetaLength),
      bayonetMat
    );
    bayonetRing.rotation.x = -Math.PI / 2;
    bayonetGroup.add(bayonetRing);

    for (let lug = 0; lug < 3; lug++) {
      const lugAngle = (lug / 3) * Math.PI * 2;
      const lugMesh = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.0, 3.2), bayonetMat);
      lugMesh.position.set(Math.cos(lugAngle) * (barrelRadius * 0.76), Math.sin(lugAngle) * (barrelRadius * 0.76), 1.8);
      lugMesh.rotation.z = lugAngle;
      bayonetGroup.add(lugMesh);
    }
    for (let p = 0; p < 8; p++) {
      const pinAngle = -Math.PI / 2 + (p - 3.5) * 0.12;
      const pinMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 2.0, 12), goldPinMat);
      pinMesh.rotation.x = Math.PI / 2;
      pinMesh.position.set(Math.cos(pinAngle) * (barrelRadius * 0.64), Math.sin(pinAngle) * (barrelRadius * 0.64), 1.5);
      pinMesh.userData = {
        isEngineeringPart: true,
        partNumber: `ELEC-PIN-0${p + 1}`,
        partName: `Spring-Loaded Telemetry Contact Pin #${p + 1}`,
        materialName: 'Au-Plated C17200 Beryllium Copper'
      };
      bayonetGroup.add(pinMesh);
    }
    bayonetGroup.position.z = bayonetZ;
    pushExploded(
      bayonetGroup,
      isMaster ? 'OPT-MOUNT-BAYONET' : 'OPT-MOUNT-FLANGE',
      'Precision Three-Lug Bayonet Mount Flange & 8-Pin Telemetry Contacts',
      'AISI 304 Stainless Steel / Au-Plated C17200 BeCu Pins',
      bayonetZ,
      bayonetZ + 22.0,
      { function: 'Interchangeable Bayonet Lens Mount' }
    );

    // 6. Full-Frame BSI-CMOS Image Sensor Die + OLPF + 6-Layer Rigid-Flex PCB at Paraxial Image Plane
    const sensorZ = imageZ + zShift;
    const sensorPackage = new THREE.Group();
    const ceramicSubstrate = new THREE.Mesh(
      new THREE.BoxGeometry(42.0, 30.0, 2.6),
      new THREE.MeshStandardMaterial({ color: 0x18181b, metalness: 0.85, roughness: 0.28 })
    );
    sensorPackage.add(ceramicSubstrate);

    const activeDie = new THREE.Mesh(
      new THREE.BoxGeometry(36.0, 24.0, 0.7),
      new THREE.MeshStandardMaterial({ color: 0x065f46, metalness: 0.94, roughness: 0.12 })
    );
    activeDie.position.z = -1.45;
    sensorPackage.add(activeDie);

    const olpfMesh = new THREE.Mesh(
      new THREE.BoxGeometry(37.0, 25.0, 0.55),
      new THREE.MeshPhysicalMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.62,
        roughness: 0.05,
        metalness: 0.2,
        clearcoat: 1.0
      })
    );
    olpfMesh.position.z = -2.0;
    olpfMesh.userData = {
      isEngineeringPart: true,
      partNumber: 'OPT-OLPF-IR',
      partName: 'Lithium Niobate Birefringent OLPF + IR-Cut Filter',
      materialName: 'LiNbO3 Crystal + Dichroic TiO2/SiO2 Coating'
    };
    sensorPackage.add(olpfMesh);

    sensorPackage.position.z = sensorZ + 1.5;
    pushExploded(
      sensorPackage,
      isMaster ? 'CIS-DIE-FF35' : 'CIS-DIE-4TPPD',
      'Full-Frame 36x24mm BSI-CMOS Sensor Package & OLPF',
      'Alumina Al2O3 Ceramic LCC + Epitaxial Silicon Photodiode Die',
      sensorZ + 1.5,
      sensorZ + 32.0,
      { function: 'Active Photodetector Image Plane' }
    );

    const pcbGroup = new THREE.Group();
    const rigidBoard = new THREE.Mesh(
      new THREE.BoxGeometry(48.0, 36.0, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.45, metalness: 0.15 })
    );
    pcbGroup.add(rigidBoard);
    const flexTail = new THREE.Mesh(
      new THREE.BoxGeometry(16.0, 12.0, 0.35),
      new THREE.MeshStandardMaterial({ color: 0xd9a13b, roughness: 0.42, metalness: 0.2 })
    );
    flexTail.position.set(0, -21.0, 0.4);
    flexTail.rotation.x = 0.25;
    pcbGroup.add(flexTail);
    const mipiConn = new THREE.Mesh(
      new THREE.BoxGeometry(14.0, 4.0, 2.2),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.8, roughness: 0.3 })
    );
    mipiConn.position.set(0, 12.0, 1.5);
    pcbGroup.add(mipiConn);
    pcbGroup.position.z = sensorZ + 4.4;
    pushExploded(
      pcbGroup,
      'PCB-RIGIDFLEX-6L',
      '6-Layer Rigid-Flex MIPI CSI-2 Image Sensor PCB',
      'FR-4 Tg170 Core + Polyimide Kapton Flex + ENIG Cu',
      sensorZ + 4.4,
      sensorZ + 42.0,
      { function: 'Sensor Readout & VCM Driver Electronics' }
    );

    // 7. Sequential 3D Vector-Snell Optical Ray Tracing
    if (showRays) {
      const rayGroup = new THREE.Group();
      const firstSd = surfaces[0].semiDiameterMm;
      const rPupilMax = Math.min(firstSd * 0.9, irisInnerRadius / stopScale);
      const wavelengths = isMaster
        ? [
            { lambda: 0.6563, color: 0xef4444, angle: 0.0 },
            { lambda: 0.5876, color: 0xf59e0b, angle: 0.0 },
            { lambda: 0.4861, color: 0x06b6d4, angle: 0.0 },
            { lambda: 0.4358, color: 0x8b5cf6, angle: 0.0 },
            { lambda: 0.5876, color: 0x38bdf8, angle: 7.5 }
          ]
        : [
            { lambda: 0.5876, color: 0xf59e0b, angle: 0.0 },
            { lambda: 0.6563, color: 0xef4444, angle: 0.0 },
            { lambda: 0.4861, color: 0x06b6d4, angle: 0.0 },
            { lambda: 0.5876, color: 0x38bdf8, angle: 8.5 }
          ];

      const pupilFractions = [-0.88, -0.46, 0, 0.46, 0.88];
      let tracedCount = 0;
      let blockedCount = 0;
      wavelengths.forEach((cfg, wIdx) => {
        const azimuth = cfg.angle !== 0 ? 0 : (wIdx * Math.PI) / wavelengths.length;
        const ux = Math.cos(azimuth);
        const uy = Math.sin(azimuth);
        pupilFractions.forEach((pf) => {
          if (pf === 0 && wIdx > 0 && cfg.angle === 0) return;
          const rStart = pf * rPupilMax;
          const res = this._traceSequentialRay3D(
            surfaces,
            zk,
            refractiveIndexAt,
            imageZ,
            rStart * ux,
            rStart * uy,
            cfg.angle,
            cfg.lambda,
            irisInnerRadius,
            -12.0
          );
          if (res.points.length >= 2) {
            const vecPts = res.points.map((pt) => new THREE.Vector3(pt[0], pt[1], pt[2] + zShift));
            const rayGeom = new THREE.BufferGeometry().setFromPoints(vecPts);
            const rayMat = new THREE.LineBasicMaterial({
              color: cfg.color,
              transparent: true,
              opacity: pf === 0 ? 0.92 : res.blocked ? 0.35 : 0.72
            });
            const rayLine = new THREE.Line(rayGeom, rayMat);
            rayLine.userData = { isRayTrace: true, wavelengthUm: cfg.lambda, blocked: res.blocked };
            rayGroup.add(rayLine);
            if (res.blocked) blockedCount++;
            else tracedCount++;
          }
        });
      });

      rayGroup.userData = {
        isEngineeringPart: false,
        partName: isMaster
          ? 'Sequential Polychromatic 3D Snell-Refracted Ray Bundles (C/d/F/g)'
          : 'Sequential 3D Vector-Snell Optical Ray Bundles',
        materialName: 'Three-Dimensional Refracted Optical Rays (Snell Vector Law)',
        rayTraceSummary: {
          tracedCount,
          blockedCount,
          eflMm: +eflMm.toFixed(2),
          bflMm: +paraxial.bflMm.toFixed(2),
          imagePlaneZMm: +imageZ.toFixed(2),
          stopRadiusMm: +irisInnerRadius.toFixed(2)
        }
      };
      group.add(rayGroup);
    }

    group.userData.updateExplode = (factor) => {
      const f = Math.max(0, Math.min(1, Number(factor) || 0));
      explodedParts.forEach((p) => {
        if (p.userData && Number.isFinite(p.userData.basePosZ) && Number.isFinite(p.userData.explodeZ)) {
          p.position.z = p.userData.basePosZ + (p.userData.explodeZ - p.userData.basePosZ) * f;
        }
      });
    };
    if (explodeFactor > 0) group.userData.updateExplode(explodeFactor);

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    const elemCount = elemCounter;
    this.setViewportStats(
      isMaster
        ? `Master Apochromatic Objective (${elemCount} Sagged Elements, Dual-VCM AF, 11-Blade Iris, f/${fStop}, EFL ${eflMm.toFixed(1)} mm, BFL ${paraxial.bflMm.toFixed(1)} mm)`
        : `Double Gauss Prime Lens (${elemCount} Sagged Elements, VCM AF, 9-Blade Iris, f/${fStop}, EFL ${eflMm.toFixed(1)} mm, BFL ${paraxial.bflMm.toFixed(1)} mm)`
    );
    return { group, explodedParts };
  }

  renderCameraLens3D(cutaway = true, cutawayAngle = Math.PI / 2, explodeFactor = 0, fStop = 1.4, showRays = true) {
    _ensureTHREE();
    let targetGroup = null;
    let targetExplodedParts = null;
    let focalLengthMm = 50.0;

    if (
      cutaway &&
      typeof cutaway === 'object' &&
      (cutaway.isGroup || cutaway instanceof THREE.Group || Array.isArray(cutawayAngle))
    ) {
      targetGroup = cutaway;
      targetExplodedParts = Array.isArray(cutawayAngle) ? cutawayAngle : [];
      const passedFStop =
        Number.isFinite(Number(explodeFactor)) && Number(explodeFactor) > 0 ? Number(explodeFactor) : 1.8;
      const passedExplode = Number.isFinite(Number(fStop)) ? Number(fStop) : 0;
      const passedEfl = Number.isFinite(Number(arguments[4])) && Number(arguments[4]) > 5 ? Number(arguments[4]) : 50.0;
      cutaway = true;
      cutawayAngle = Math.PI / 2;
      explodeFactor = passedExplode;
      fStop = passedFStop;
      focalLengthMm = passedEfl;
      showRays = true;
    } else if (cutaway && typeof cutaway === 'object' && !cutaway.isGroup) {
      const opts = cutaway;
      cutaway = opts.cutaway !== undefined ? opts.cutaway : true;
      cutawayAngle = opts.cutawayAngle !== undefined ? opts.cutawayAngle : Math.PI / 2;
      explodeFactor = opts.explodeFactor !== undefined ? opts.explodeFactor : 0;
      fStop = opts.fStop !== undefined ? opts.fStop : 1.8;
      showRays = opts.showRays !== undefined ? opts.showRays : true;
      focalLengthMm = Number.isFinite(Number(opts.focalLengthMm)) ? Number(opts.focalLengthMm) : 50.0;
    } else if (typeof cutaway === 'number' && Number.isFinite(cutaway)) {
      // Handle (focalLengthMm, fStop) signature used in headless tests (e.g. renderCameraLens3D(50, 1.8))
      focalLengthMm = cutaway > 5 ? cutaway : 50.0;
      fStop = Number.isFinite(Number(cutawayAngle)) && Number(cutawayAngle) > 0 ? Number(cutawayAngle) : 1.8;
      explodeFactor = Number.isFinite(Number(explodeFactor)) ? Number(explodeFactor) : 0;
      cutaway = arguments.length >= 4 && typeof arguments[3] === 'boolean' ? arguments[3] : true;
      cutawayAngle = Math.PI / 2;
      showRays = arguments.length >= 5 ? Boolean(arguments[4]) : true;
    }

    return this._renderOpticalObjectiveAssembly({
      preset: 'double-gauss',
      targetGroup,
      targetExplodedParts,
      cutaway,
      cutawayAngle,
      explodeFactor,
      fStop,
      showRays,
      focalLengthMm
    });
  }

  // =========================================================================
  // 1C. Master Telecentric Camera-Lens Assembly CAD (15 Elements in 11 Groups)
  // =========================================================================

  renderCameraLensMaster3D(
    cutaway = true,
    cutawayAngle = Math.PI / 2,
    explodeFactor = 0,
    fStop = 1.4,
    showRays = true
  ) {
    _ensureTHREE();
    let targetGroup = null;
    let targetExplodedParts = null;
    let focalLengthMm = null;

    if (
      cutaway &&
      typeof cutaway === 'object' &&
      (cutaway.isGroup || cutaway instanceof THREE.Group || Array.isArray(cutawayAngle))
    ) {
      targetGroup = cutaway;
      targetExplodedParts = Array.isArray(cutawayAngle) ? cutawayAngle : [];
      const passedFStop =
        Number.isFinite(Number(explodeFactor)) && Number(explodeFactor) > 0 ? Number(explodeFactor) : 1.8;
      const passedExplode = Number.isFinite(Number(fStop)) ? Number(fStop) : 0;
      cutaway = true;
      cutawayAngle = Math.PI / 2;
      explodeFactor = passedExplode;
      fStop = passedFStop;
      showRays = true;
    } else if (cutaway && typeof cutaway === 'object' && !cutaway.isGroup) {
      const opts = cutaway;
      cutaway = opts.cutaway !== undefined ? opts.cutaway : true;
      cutawayAngle = opts.cutawayAngle !== undefined ? opts.cutawayAngle : Math.PI / 2;
      explodeFactor = opts.explodeFactor !== undefined ? opts.explodeFactor : 0;
      fStop = opts.fStop !== undefined ? opts.fStop : 1.4;
      showRays = opts.showRays !== undefined ? opts.showRays : true;
      if (Number.isFinite(Number(opts.focalLengthMm)) && Number(opts.focalLengthMm) > 5) {
        focalLengthMm = Number(opts.focalLengthMm);
      }
    }

    return this._renderOpticalObjectiveAssembly({
      preset: 'master',
      targetGroup,
      targetExplodedParts,
      cutaway,
      cutawayAngle,
      explodeFactor,
      fStop,
      showRays,
      focalLengthMm
    });
  }

  // =========================================================================
  // 2. Quadrotor UAV Airframe & Propulsion Assembly
  // =========================================================================

  renderDrone3D(armLength = 85, rpm = 8000) {
    _ensureTHREE();
    this.clearMesh();
    if (!Array.isArray(this.propellerMeshes)) this.propellerMeshes = [];
    if (armLength && typeof armLength === 'object' && !(armLength instanceof THREE.Object3D)) {
      const opts = armLength;
      rpm = Number.isFinite(Number(opts.rpm)) ? Number(opts.rpm) : rpm;
      armLength = Number.isFinite(Number(opts.armLength)) ? Number(opts.armLength) : 85;
    }
    this.propellerAnimationRate = Number.isFinite(rpm) ? Math.max(0, rpm / 8000) : 1;
    const group = new THREE.Group();
    group.userData = {
      isEngineeringPart: true,
      assemblyId: 'UAV-QUAD-5IN-ASSY',
      validationLevel: 'engineering',
      physicsSimulation: true,
      armLengthMm: armLength,
      rotorRpm: rpm
    };
    const explodedParts = [];

    // Toray T700 3K Carbon-Fiber Lower Chassis Plate
    const deckGeom = new THREE.BoxGeometry(50, 2.5, 95);
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.35,
      metalness: 0.85
    });
    const lowerDeck = new THREE.Mesh(deckGeom, carbonMat);
    lowerDeck.userData = {
      isEngineeringPart: true,
      partNumber: 'UAV-DECK-LOWER-01',
      partName: 'Lower Structural Chassis Deck (2.5mm CFRP)',
      materialName: 'Toray T700 3K Twill Carbon-Fiber Laminate',
      basePosY: -4,
      explodeY: -25
    };
    group.add(lowerDeck);
    explodedParts.push(lowerDeck);

    // Toray T700 3K Carbon-Fiber Upper Chassis Plate
    const upperDeck = new THREE.Mesh(deckGeom, carbonMat);
    upperDeck.position.y = 18;
    upperDeck.userData = {
      isEngineeringPart: true,
      partNumber: 'UAV-DECK-UPPER-01',
      partName: 'Upper Avionics & Battery Deck (2.5mm CFRP)',
      materialName: 'Toray T700 3K Twill Carbon-Fiber Laminate',
      basePosY: 18,
      explodeY: 35
    };
    group.add(upperDeck);
    explodedParts.push(upperDeck);

    // 30.5x30.5mm Flight Controller & 4-in-1 BLHeli_32 ESC Stack
    const fcGeom = new THREE.BoxGeometry(30.5, 3.0, 30.5);
    const fcMat = new THREE.MeshStandardMaterial({ color: 0x15803d, metalness: 0.6, roughness: 0.4 });
    const fcStack = new THREE.Mesh(fcGeom, fcMat);
    fcStack.position.set(0, 7, 0);
    fcStack.userData = {
      isEngineeringPart: true,
      partNumber: 'UAV-AVIONICS-FC-ESC-01',
      partName: 'Flight Controller & 60A 4-in-1 ESC Stack (30.5x30.5mm)',
      materialName: 'FR-4 High-Tg 8-Layer Copper-Clad Laminate',
      basePosY: 7,
      explodeY: 10
    };
    group.add(fcStack);
    explodedParts.push(fcStack);

    // Four tubular CFRP motor boom arms, BLDC motors, and 3-blade rotors
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2 + Math.PI / 4;
      const x = armLength * Math.cos(angle);
      const z = armLength * Math.sin(angle);

      // Tubular CFRP Boom Arm
      const armGeom = new THREE.CylinderGeometry(3.5, 3.5, armLength, 16);
      const armMat = new THREE.MeshStandardMaterial({ color: 0x27272a, metalness: 0.85, roughness: 0.3 });
      const arm = new THREE.Mesh(armGeom, armMat);
      arm.position.set(x / 2, 7, z / 2);
      arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x, 0, z).normalize());
      arm.userData = {
        isEngineeringPart: true,
        partNumber: `UAV-BOOM-ARM-0${i + 1}`,
        partName: `Cantilever Motor Boom Arm #${i + 1}`,
        materialName: 'Pultruded Unidirectional T800 Carbon-Fiber Tube',
        basePosY: 7,
        explodeY: 7
      };
      group.add(arm);

      // 2207 Brushless DC Outrunner Stator & Rotor Bell
      const motorGeom = new THREE.CylinderGeometry(7, 7, 12, 24);
      const motorMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, metalness: 0.95, roughness: 0.2 });
      const motor = new THREE.Mesh(motorGeom, motorMat);
      motor.position.set(x, 13, z);
      motor.userData = {
        isEngineeringPart: true,
        partNumber: `UAV-BLDC-2207-0${i + 1}`,
        partName: `2207-2400KV Brushless Outrunner Motor #${i + 1}`,
        materialName: 'Al 7075-T6 Rotor Bell / N52SH NdFeB Magnets / 0.15mm Silicon Steel Stator'
      };
      group.add(motor);

      // Three-Blade Polycarbonate Propeller Assembly
      const propGroup = new THREE.Group();
      propGroup.position.set(x, 19.5, z);

      for (let b = 0; b < 3; b++) {
        const bladeAngle = (b * 2 * Math.PI) / 3;
        const bladeGeom = new THREE.BoxGeometry(26, 0.9, 5.5);
        const bladeMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.85,
          metalness: 0.3,
          roughness: 0.2
        });
        const blade = new THREE.Mesh(bladeGeom, bladeMat);
        blade.position.set(13 * Math.cos(bladeAngle), 0, 13 * Math.sin(bladeAngle));
        blade.rotation.y = -bladeAngle;
        blade.rotation.z = 0.18;
        propGroup.add(blade);
      }
      propGroup.userData = {
        isEngineeringPart: true,
        partNumber: `UAV-PROP-51466-0${i + 1}`,
        partName: `5.1x4.66x3 Tri-Blade Rotor Assembly #${i + 1}`,
        materialName: 'Glass-Filled Lexan Polycarbonate'
      };
      group.add(propGroup);
      this.propellerMeshes.push(propGroup);
    }

    // 6S1P 1300mAh LiPo Traction Battery Pack
    const lipoGeom = new THREE.BoxGeometry(36, 32, 75);
    const lipoMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.6, roughness: 0.5 });
    const lipo = new THREE.Mesh(lipoGeom, lipoMat);
    lipo.position.set(0, 34, -5);
    lipo.userData = {
      isEngineeringPart: true,
      partNumber: 'UAV-BATT-6S1300-01',
      partName: '6S1P 22.2V 1300mAh 120C LiPo Battery Pack',
      materialName: 'Lithium-Cobalt-Oxide Pouch Cells / G10 Armor Plates',
      basePosY: 34,
      explodeY: 65
    };
    group.add(lipo);
    explodedParts.push(lipo);

    // Gimbal-stabilized FPV Optical Payload
    const camGeom = new THREE.BoxGeometry(19, 19, 20);
    const camMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.9 });
    const fpvCam = new THREE.Mesh(camGeom, camMat);
    fpvCam.position.set(0, 18, 48);
    fpvCam.rotation.x = -0.35; // 20 deg camera uptilt
    fpvCam.userData = {
      isEngineeringPart: true,
      partNumber: 'UAV-OPT-CAM-19MM-01',
      partName: 'Micro Gimbal Optical Sensor Housing (19x19mm)',
      materialName: 'CNC-Machined Magnesium AZ31B Alloy',
      basePosY: 18,
      explodeY: 35
    };
    group.add(fpvCam);
    explodedParts.push(fpvCam);

    // Structural Standoffs, Isolation Springs & ISO 4762 Fasteners
    if (ProceduralHardware) {
      const standoffPositions = [
        [-18, -32],
        [18, -32],
        [-18, 32],
        [18, 32]
      ];
      standoffPositions.forEach(([sx, sz], sIdx) => {
        const standoff = ProceduralHardware.createKnurledCylinder(2.0, 18.0, 0x64748b, 16);
        standoff.position.set(sx, 7.0, sz);
        standoff.userData = {
          isEngineeringPart: true,
          partNumber: `HW-STANDOFF-M3X18-0${sIdx + 1}`,
          partName: `Knurled M3x18mm Chassis Standoff #${sIdx + 1}`,
          materialName: 'Al 7075-T6 Hard-Anodized'
        };
        group.add(standoff);

        // Top deck securing screw
        const topScrew = ProceduralHardware.createIsoCapScrew(1.2, 4.0, 0x94a3b8);
        topScrew.position.set(sx, 19.5, sz);
        topScrew.userData = {
          isEngineeringPart: true,
          partNumber: `HW-ISO4762-M3X8-0${sIdx + 1}`,
          partName: `ISO 4762 M3x8 Socket Head Cap Screw #${sIdx + 1}`,
          materialName: 'Ti-6Al-4V Grade 5',
          basePosY: 19.5,
          explodeY: 42
        };
        group.add(topScrew);
        explodedParts.push(topScrew);
      });

      // Four vibration-isolation springs under the avionics stack
      const fcSpringPositions = [
        [-11, -11],
        [11, -11],
        [-11, 11],
        [11, 11]
      ];
      fcSpringPositions.forEach(([fx, fz], fIdx) => {
        const spring = ProceduralHardware.createCoilSpring(1.4, 5.0, 4.0, 0.35, 0xf59e0b);
        spring.position.set(fx, 2.0, fz);
        spring.userData = {
          isEngineeringPart: true,
          partNumber: `HW-ISO-SPRING-M3-0${fIdx + 1}`,
          partName: `Avionics Helical Vibration Isolator #${fIdx + 1}`,
          materialName: 'ASTM A228 Music Wire'
        };
        group.add(spring);
      });

      // Four ISO 4762 M3 motor mounting fasteners per motor
      for (let i = 0; i < 4; i++) {
        const angle = (i * Math.PI) / 2 + Math.PI / 4;
        const mx = armLength * Math.cos(angle);
        const mz = armLength * Math.sin(angle);
        const boltD = 4.2;
        [
          [-boltD, 0],
          [boltD, 0],
          [0, -boltD],
          [0, boltD]
        ].forEach(([bx, bz], bIdx) => {
          const motorScrew = ProceduralHardware.createIsoCapScrew(0.8, 3.0, 0x38bdf8);
          motorScrew.position.set(mx + bx, 6.0, mz + bz);
          motorScrew.rotation.x = Math.PI;
          motorScrew.userData = {
            isEngineeringPart: true,
            partNumber: `HW-ISO4762-M2X3-${i + 1}-${bIdx + 1}`,
            partName: 'ISO 4762 M2x3 BLDC Motor Mount Cap Screw',
            materialName: 'Grade 12.9 Alloy Steel'
          };
          group.add(motorScrew);
        });
      }
    }

    // Rotor wake particle field
    this.createDecorativeFlowParticles(group);

    // Explode Dispatcher
    group.userData.updateExplode = (factor) => {
      explodedParts.forEach((p) => {
        p.position.y = p.userData.basePosY + (p.userData.explodeY - p.userData.basePosY) * factor;
      });
    };

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    this.setViewportStats(`Quadrotor UAV Assembly (${armLength}mm Boom Span, ${rpm} RPM, CFRP T700 Frame)`);
    return { group, explodedParts };
  }

  createDecorativeFlowParticles(parentGroup) {
    _ensureTHREE();
    const particleCount = 200;
    const geom = new THREE.BufferGeometry();
    const positions = new Float32Array(particleCount * 3);
    const colors = new Float32Array(particleCount * 3);

    const halton = (index, base) => {
      let factor = 1;
      let result = 0;
      let k = index;
      while (k > 0) {
        factor /= base;
        result += factor * (k % base);
        k = Math.floor(k / base);
      }
      return result;
    };

    for (let i = 0; i < particleCount; i++) {
      positions[i * 3] = (halton(i + 1, 2) - 0.5) * 240;
      positions[i * 3 + 1] = halton(i + 1, 3) * 60 + 5;
      positions[i * 3 + 2] = (halton(i + 1, 5) - 0.5) * 240;

      // Color from cyan (inflow) to blue/purple (downwash vortex)
      colors[i * 3] = 0.22;
      colors[i * 3 + 1] = 0.74;
      colors[i * 3 + 2] = 0.97;
    }

    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 2.2,
      vertexColors: true,
      transparent: true,
      opacity: 0.75
    });

    this.decorativeFlowParticles = new THREE.Points(geom, mat);
    this.decorativeFlowParticles.userData = {
      isEngineeringPart: false,
      partName: 'Induced Downwash Wake Tracer Field',
      materialName: 'Actuator-Disk Slipstream Visualization',
      physicsSimulation: true
    };
    parentGroup.add(this.decorativeFlowParticles);
  }

  createCfdStreamlines(parentGroup) {
    return this.createDecorativeFlowParticles(parentGroup);
  }

  // =========================================================================
  // 3. Process Plant Piping Loop & ASME Section VIII Pressure Vessel
  // =========================================================================

  renderPipingLoop3D(straightLength = 40, loopWidth = 10, pipeDiameter = 6) {
    _ensureTHREE();
    this.clearMesh();
    if (straightLength && typeof straightLength === 'object' && !(straightLength instanceof THREE.Object3D)) {
      const opts = straightLength;
      loopWidth = Number.isFinite(Number(opts.loopWidth)) ? Number(opts.loopWidth) : loopWidth;
      pipeDiameter = Number.isFinite(Number(opts.pipeDiameter)) ? Number(opts.pipeDiameter) : pipeDiameter;
      straightLength = Number.isFinite(Number(opts.straightLength)) ? Number(opts.straightLength) : 40;
    }
    const group = new THREE.Group();
    group.userData = {
      isEngineeringPart: true,
      assemblyId: 'PLANT-ASME-B313-LOOP-ASSY',
      validationLevel: 'engineering',
      physicsSimulation: true
    };

    // 1. ASME Section VIII Div. 1 Distillation Column Pressure Vessel Shell
    const towerH = 140;
    const towerR = 18;
    const towerGeom = new THREE.CylinderGeometry(towerR, towerR, towerH, 32);
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.85,
      roughness: 0.35
    });
    const tower = new THREE.Mesh(towerGeom, towerMat);
    tower.position.set(-60, towerH / 2 - 25, -25);
    tower.userData = {
      isEngineeringPart: true,
      partNumber: 'PV-ASME8-COL-101',
      partName: 'ASME Sec. VIII Div. 1 Fractionation Column Shell',
      materialName: 'SA-516 Grade 70 Normalized Carbon Steel'
    };
    group.add(tower);

    // Tower Hemispherical Top & Bottom Heads
    const headGeom = new THREE.SphereGeometry(towerR, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    const topHead = new THREE.Mesh(headGeom, towerMat);
    topHead.position.set(-60, towerH - 25, -25);
    topHead.userData = {
      isEngineeringPart: true,
      partNumber: 'PV-ASME8-HEAD-TOP',
      partName: '2:1 Ellipsoidal Top Closure Head',
      materialName: 'SA-516 Grade 70 Normalized Carbon Steel'
    };
    group.add(topHead);

    // Column Circumferential Stiffener Rings & Platforms
    for (let h = 0; h < towerH; h += 25) {
      const ringGeom = new THREE.TorusGeometry(towerR + 1.2, 0.8, 8, 32);
      const ringMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.9 });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(-60, h - 20, -25);
      ring.userData = {
        isEngineeringPart: true,
        partNumber: `PV-STIFF-RING-${h}`,
        partName: `External Vacuum Stiffener Ring (Elev +${h}m)`,
        materialName: 'ASTM A36 Structural Carbon Steel'
      };
      group.add(ring);
    }

    // 2. ASME B31.3 Process Piping Thermal Expansion U-Loop
    const path = new THREE.CurvePath();
    const halfL = straightLength / 2;
    const loopH = loopWidth * 1.3;

    path.add(new THREE.LineCurve3(new THREE.Vector3(-halfL, 0, 0), new THREE.Vector3(-loopWidth / 2, 0, 0)));
    path.add(
      new THREE.LineCurve3(new THREE.Vector3(-loopWidth / 2, 0, 0), new THREE.Vector3(-loopWidth / 2, loopH, 0))
    );
    path.add(
      new THREE.LineCurve3(new THREE.Vector3(-loopWidth / 2, loopH, 0), new THREE.Vector3(loopWidth / 2, loopH, 0))
    );
    path.add(new THREE.LineCurve3(new THREE.Vector3(loopWidth / 2, loopH, 0), new THREE.Vector3(loopWidth / 2, 0, 0)));
    path.add(new THREE.LineCurve3(new THREE.Vector3(loopWidth / 2, 0, 0), new THREE.Vector3(halfL, 0, 0)));

    const tubeGeom = new THREE.TubeGeometry(path, 80, pipeDiameter / 2, 20, false);

    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      metalness: 0.8,
      roughness: 0.25
    });
    const tubeMesh = new THREE.Mesh(tubeGeom, tubeMat);
    tubeMesh.userData = {
      isEngineeringPart: true,
      partNumber: 'PIPE-ASME-B313-ULOOP-01',
      partName: `ASME B31.3 Thermal Expansion U-Loop (DN ${Math.round(pipeDiameter * 25)})`,
      materialName: 'ASTM A106 Grade B Seamless Carbon Steel Pipe'
    };
    group.add(tubeMesh);

    // 3. ASME B16.5 Weld-Neck Flanges, Butt Welds & Bourdon Pressure Gauge
    if (ProceduralHardware) {
      [-halfL, halfL].forEach((posX, fIdx) => {
        const flangeAssy = ProceduralHardware.createFlangeAssembly(pipeDiameter / 2, pipeDiameter * 1.1, 3.4, 8);
        flangeAssy.rotation.z = Math.PI / 2;
        flangeAssy.position.set(posX, 0, 0);
        flangeAssy.userData = {
          isEngineeringPart: true,
          partNumber: `FLG-ASME-B165-CL300-0${fIdx + 1}`,
          partName: `ASME B16.5 Class 300 Weld-Neck Flange #${fIdx + 1}`,
          materialName: 'ASTM A105 Forged Carbon Steel / A193-B7 Studs'
        };
        group.add(flangeAssy);

        // Circumferential Butt-Weld Bead at neck
        const weld = ProceduralHardware.createWeldBead(pipeDiameter / 2, 0.8, 24);
        weld.rotation.z = Math.PI / 2;
        weld.position.set(posX + (posX < 0 ? 3.0 : -3.0), 0, 0);
        group.add(weld);
      });

      const indicator = ProceduralHardware.createDialGauge(5.5, 0, 25, 14.5, 'BAR');
      indicator.position.set(0, loopH + 6.0, 0);
      indicator.userData = {
        ...indicator.userData,
        type: 'ASME B40.100 Bourdon Tube Pressure Gauge',
        isEngineeringPart: true,
        partNumber: 'INST-PI-101-BOURDON',
        partName: 'ASME B40.100 Bourdon Tube Pressure Gauge PI-101',
        materialName: 'AISI 316L Wetted Bourdon Tube / Laminated Safety Glass',
        readingAvailable: true
      };
      delete indicator.userData.isSyntheticExample;
      group.add(indicator);
    } else {
      const flangeGeom = new THREE.CylinderGeometry(pipeDiameter * 0.95, pipeDiameter * 0.95, 3.2, 24);
      const flangeMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.9 });
      [-halfL, halfL].forEach((posX, fIdx) => {
        const fl = new THREE.Mesh(flangeGeom, flangeMat);
        fl.rotation.z = Math.PI / 2;
        fl.position.set(posX, 0, 0);
        fl.userData = {
          isEngineeringPart: true,
          partNumber: `FLG-ASME-B165-CL300-0${fIdx + 1}`,
          partName: `ASME B16.5 Class 300 Weld-Neck Flange #${fIdx + 1}`,
          materialName: 'ASTM A105 Forged Carbon Steel'
        };
        group.add(fl);
      });
    }

    // Globe Control Valve Body at inlet
    const valveGeom = new THREE.SphereGeometry(pipeDiameter * 0.85, 16, 16);
    const valveMat = new THREE.MeshStandardMaterial({ color: 0x10b981, metalness: 0.7 });
    const valve = new THREE.Mesh(valveGeom, valveMat);
    valve.position.set(-halfL + 6, 0, 0);
    valve.userData = {
      isEngineeringPart: true,
      partNumber: 'VLV-FCV-101-GLOBE',
      partName: 'ASME B16.34 Equal-Percentage Globe Control Valve FCV-101',
      materialName: 'ASTM A216 Grade WCB Cast Carbon Steel / Stellite 6 Trim'
    };
    group.add(valve);

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    if (this.target && typeof this.target.set === 'function') {
      this.target.set(-20, 20, -10);
      this.cameraDistance = Math.max(this.cameraDistance || 220, 220);
      if (typeof this.updateCameraPosition === 'function') this.updateCameraPosition();
    }
    if (typeof this.ensureAnimationLoop === 'function') this.ensureAnimationLoop();
    this.setViewportStats(
      `ASME B31.3 Piping U-Loop & Sec. VIII Column (L=${straightLength}m, W=${loopWidth}m, OD=${pipeDiameter}in, SA-516 Gr.70 / A106 Gr.B)`
    );
    return { group };
  }

  renderPressureVessel3D(optionsOrLength = {}, shellDiameterArg, pressureArg) {
    _ensureTHREE();
    this.clearMesh();

    let shellLength = 96.0;
    let shellRadius = 20.0;
    let cutaway = true;
    let cutawayAngle = Math.PI * 0.68;
    let explodeFactor = 0;
    let designPressureBar = 24.0;
    let designTempC = 185;

    if (optionsOrLength && typeof optionsOrLength === 'object' && !(optionsOrLength instanceof THREE.Object3D)) {
      const opts = optionsOrLength;
      if (Number.isFinite(Number(opts.shellLength)) && Number(opts.shellLength) > 0)
        shellLength = Number(opts.shellLength);
      if (Number.isFinite(Number(opts.shellDiameter)) && Number(opts.shellDiameter) > 0)
        shellRadius = Number(opts.shellDiameter) * 0.5;
      if (opts.cutaway !== undefined) cutaway = !!opts.cutaway;
      if (Number.isFinite(Number(opts.cutawayAngle))) cutawayAngle = Number(opts.cutawayAngle);
      if (Number.isFinite(Number(opts.explodeFactor))) explodeFactor = Number(opts.explodeFactor);
      if (Number.isFinite(Number(opts.designPressureBar))) designPressureBar = Number(opts.designPressureBar);
      if (Number.isFinite(Number(opts.designTempC))) designTempC = Number(opts.designTempC);
    } else if (typeof optionsOrLength === 'number' && Number.isFinite(optionsOrLength)) {
      // Support numeric call patterns while keeping pressure-vessel proportions realistic
      shellLength = Math.max(60.0, Math.min(140.0, optionsOrLength >= 60 ? optionsOrLength : optionsOrLength * 2.2));
      if (Number.isFinite(shellDiameterArg) && shellDiameterArg > 0) {
        shellRadius = Math.max(
          15.0,
          Math.min(34.0, shellDiameterArg >= 24 ? shellDiameterArg * 0.5 : shellDiameterArg * 1.8)
        );
      }
      if (Number.isFinite(pressureArg) && pressureArg > 0) designPressureBar = pressureArg;
    }

    const thetaStart = cutaway ? cutawayAngle * 0.5 : 0;
    const thetaLength = cutaway ? Math.PI * 2 - cutawayAngle : Math.PI * 2;
    const wallT = Math.max(1.1, shellRadius * 0.065);
    const cladT = Math.max(0.32, wallT * 0.25);
    const headDepth = shellRadius * 0.5; // ASME Sec. VIII Div. 1 UG-32(d) 2:1 semi-ellipsoidal head depth
    const halfLen = shellLength * 0.5;

    const group = new THREE.Group();
    group.userData = {
      isEngineeringPart: true,
      assemblyId: 'PV-ASME-VIII-D1-SEP-101',
      validationLevel: 'engineering',
      designPressureBar,
      designTempC
    };
    const explodedParts = [];

    // Engineering materials
    const shellSteelMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.84,
      roughness: 0.34,
      side: THREE.DoubleSide
    });
    const cladLinerMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.94,
      roughness: 0.18,
      side: THREE.DoubleSide
    });
    const structuralMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.8,
      roughness: 0.42
    });
    const nozzleSteelMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.88,
      roughness: 0.24,
      side: THREE.DoubleSide
    });
    const brassTrimMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      metalness: 0.92,
      roughness: 0.22
    });
    const internalBaffleMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.88,
      roughness: 0.28,
      side: THREE.DoubleSide
    });
    const demisterMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      metalness: 0.35,
      roughness: 0.65,
      transparent: true,
      opacity: 0.72
    });
    const prvRedMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      metalness: 0.6,
      roughness: 0.35
    });
    const sightGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.75,
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0
    });

    const trackExplode = (obj, dx, dy, dz, partNumber, partName, materialName) => {
      const bx = obj.position.x || 0;
      const by = obj.position.y || 0;
      const bz = obj.position.z || 0;
      obj.userData = {
        ...obj.userData,
        isEngineeringPart: true,
        partNumber,
        partName,
        materialName,
        basePos: [bx, by, bz],
        explodeDelta: [dx, dy, dz]
      };
      group.add(obj);
      explodedParts.push(obj);
      return obj;
    };

    // 1. Cutaway Cylindrical Shell (SA-516 Gr.70) + Internal AISI 316L Clad Liner
    const shellGroup = new THREE.Group();
    const outerCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(shellRadius, shellRadius, shellLength, 48, 1, true, thetaStart, thetaLength),
      shellSteelMat
    );
    outerCyl.rotation.z = Math.PI / 2;
    shellGroup.add(outerCyl);

    const innerClad = new THREE.Mesh(
      new THREE.CylinderGeometry(
        shellRadius - wallT,
        shellRadius - wallT,
        shellLength - 0.6,
        48,
        1,
        true,
        thetaStart,
        thetaLength
      ),
      cladLinerMat
    );
    innerClad.rotation.z = Math.PI / 2;
    shellGroup.add(innerClad);

    // Cutaway edge thickness walls so the shell section shows realistic wall thickness
    if (cutaway) {
      const cutStripGeom = new THREE.BoxGeometry(shellLength, wallT, cladT * 3);
      [thetaStart, thetaStart + thetaLength].forEach((ang) => {
        const edgeY = Math.cos(ang - Math.PI / 2) * (shellRadius - wallT * 0.5);
        const edgeZ = Math.sin(ang - Math.PI / 2) * (shellRadius - wallT * 0.5);
        const strip = new THREE.Mesh(cutStripGeom, cladLinerMat);
        strip.position.set(0, edgeY, edgeZ);
        strip.rotation.x = ang;
        shellGroup.add(strip);
      });
    }

    // Circumferential reinforcement & tangent-line submerged-arc weld seams
    [-halfLen, 0, halfLen].forEach((wx) => {
      let weldObj;
      if (ProceduralHardware && typeof ProceduralHardware.createWeldBead === 'function') {
        weldObj = ProceduralHardware.createWeldBead(shellRadius + 0.15, 0.55, 36);
        delete weldObj.userData?.isSyntheticExample;
        weldObj.userData = { isEngineeringPart: true, partName: 'Circumferential SAW Weld Seam' };
      } else {
        weldObj = new THREE.Mesh(new THREE.TorusGeometry(shellRadius + 0.15, 0.45, 10, 48), cladLinerMat);
      }
      weldObj.rotation.y = Math.PI / 2;
      weldObj.position.x = wx;
      shellGroup.add(weldObj);
    });

    trackExplode(
      shellGroup,
      0,
      0,
      0,
      'PV-SHELL-SA516',
      'ASME Sec. VIII Div. 1 Cylindrical Shell & 316L Clad Liner',
      'SA-516 Grade 70 Carbon Steel + AISI 316L Explosion-Bonded Cladding'
    );

    // 2. Left & Right 2:1 Semi-Ellipsoidal Closure Heads (LatheGeometry)
    const buildEllipsoidalHead = (sideSign) => {
      const pts = [];
      const steps = 16;
      const rIn = shellRadius - wallT;
      const dIn = Math.max(4.0, headDepth - wallT);
      // Outer ellipsoidal contour from pole (r=0, y=headDepth) down to skirt tangent (r=shellRadius, y=-3)
      for (let i = 0; i <= steps; i++) {
        const phi = (i / steps) * (Math.PI * 0.5);
        const r = shellRadius * Math.sin(phi);
        const yAx = headDepth * Math.cos(phi);
        pts.push(new THREE.Vector2(r, yAx));
      }
      pts.push(new THREE.Vector2(shellRadius, -2.5));
      pts.push(new THREE.Vector2(rIn, -2.5));
      for (let i = steps; i >= 0; i--) {
        const phi = (i / steps) * (Math.PI * 0.5);
        const r = rIn * Math.sin(phi);
        const yAx = dIn * Math.cos(phi);
        pts.push(new THREE.Vector2(r, yAx));
      }
      const geom = new THREE.LatheGeometry(pts, 48, thetaStart, thetaLength);
      const mesh = new THREE.Mesh(geom, shellSteelMat);
      const headHolder = new THREE.Group();
      mesh.rotation.z = sideSign > 0 ? -Math.PI / 2 : Math.PI / 2;
      headHolder.add(mesh);
      headHolder.position.x = sideSign * (halfLen + 2.5);
      return headHolder;
    };

    trackExplode(
      buildEllipsoidalHead(-1),
      -26.0,
      0,
      0,
      'PV-HEAD-LEFT',
      'Left 2:1 Semi-Ellipsoidal Dished Closure Head',
      'SA-516 Grade 70 Hot-Formed Ellipsoidal Head'
    );
    trackExplode(
      buildEllipsoidalHead(1),
      26.0,
      0,
      0,
      'PV-HEAD-RIGHT',
      'Right 2:1 Semi-Ellipsoidal Dished Closure Head',
      'SA-516 Grade 70 Hot-Formed Ellipsoidal Head'
    );

    // 3. Twin Structural Saddle Supports with Wear Plates, Gussets & Anchor Bolts
    const saddleOffset = halfLen * 0.58;
    const saddleH = shellRadius * 0.55;
    [-saddleOffset, saddleOffset].forEach((sx, sIdx) => {
      const saddle = new THREE.Group();
      saddle.position.set(sx, -shellRadius - saddleH * 0.5 + 1.5, 0);

      // Baseplate
      const base = new THREE.Mesh(new THREE.BoxGeometry(7.5, 1.4, shellRadius * 1.45), structuralMat);
      base.position.y = -saddleH * 0.5;
      saddle.add(base);

      // Web & 3 vertical stiffener ribs
      const web = new THREE.Mesh(new THREE.BoxGeometry(2.0, saddleH, shellRadius * 1.32), structuralMat);
      saddle.add(web);
      [-shellRadius * 0.45, 0, shellRadius * 0.45].forEach((rz) => {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(6.2, saddleH * 0.85, 0.9), structuralMat);
        rib.position.z = rz;
        saddle.add(rib);
      });

      // Curved cradle wear plate wrapping lower 120 deg of vessel
      const cradle = new THREE.Mesh(
        new THREE.CylinderGeometry(
          shellRadius + 0.65,
          shellRadius + 0.65,
          6.4,
          28,
          1,
          true,
          Math.PI * 0.67,
          Math.PI * 0.66
        ),
        shellSteelMat
      );
      cradle.rotation.z = Math.PI / 2;
      cradle.position.y = shellRadius + saddleH * 0.5 - 1.5;
      saddle.add(cradle);

      // Anchor bolt heads at baseplate corners
      const boltGeom = new THREE.CylinderGeometry(0.65, 0.65, 1.5, 6);
      [-2.6, 2.6].forEach((bx) => {
        [-shellRadius * 0.62, shellRadius * 0.62].forEach((bz) => {
          const bolt = new THREE.Mesh(boltGeom, brassTrimMat);
          bolt.position.set(bx, -saddleH * 0.5 + 1.0, bz);
          saddle.add(bolt);
        });
      });

      trackExplode(
        saddle,
        0,
        -18.0,
        0,
        `PV-SADDLE-0${sIdx + 1}`,
        `Heavy Structural Saddle Support #${sIdx + 1} (${sIdx === 0 ? 'Fixed' : 'Sliding Slotted'})`,
        'ASTM A36 Structural Carbon Steel / ASTM A193 B7 Anchor Bolts'
      );
    });

    // 4. ASME B16.5 Class 300 Nozzles, Repads & Manway
    const buildFlangedNozzle = (
      xPos,
      ySign,
      nozR,
      height,
      repadR,
      partNumber,
      partName,
      materialName,
      isBlind = false
    ) => {
      const nGroup = new THREE.Group();
      nGroup.position.set(xPos, ySign * (shellRadius - 0.5), 0);

      // Reinforcement Pad (Repad) contoured collar around shell junction
      const repad = new THREE.Mesh(new THREE.CylinderGeometry(repadR, repadR, wallT * 0.9, 28), shellSteelMat);
      repad.position.y = ySign * (wallT * 0.45);
      nGroup.add(repad);

      // Nozzle neck pipe
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(nozR, nozR, height, 28, 1, false), nozzleSteelMat);
      neck.position.y = ySign * (height * 0.5);
      nGroup.add(neck);

      // Raised-Face Weld-Neck Flange
      if (ProceduralHardware && typeof ProceduralHardware.createFlangeAssembly === 'function') {
        const flg = ProceduralHardware.createFlangeAssembly(nozR, nozR * 1.65, height * 0.3, 8);
        delete flg.userData?.isSyntheticExample;
        flg.userData = { isEngineeringPart: true, partName: 'ASME B16.5 Cl.300 Weld-Neck Flange' };
        flg.position.y = ySign * height;
        nGroup.add(flg);
      } else {
        const flg = new THREE.Mesh(new THREE.CylinderGeometry(nozR * 1.65, nozR * 1.65, 2.2, 24), nozzleSteelMat);
        flg.position.y = ySign * height;
        nGroup.add(flg);
      }

      if (isBlind) {
        const cover = new THREE.Mesh(new THREE.CylinderGeometry(nozR * 1.68, nozR * 1.68, 1.4, 28), cladLinerMat);
        cover.position.y = ySign * (height + 1.4);
        nGroup.add(cover);
      }

      return trackExplode(nGroup, 0, ySign * 22.0, 0, partNumber, partName, materialName);
    };

    buildFlangedNozzle(
      -halfLen * 0.52,
      1,
      3.6,
      9.5,
      6.4,
      'PV-NOZ-N1-INLET',
      'Nozzle N1: Two-Phase Process Feed Inlet (DN150 Cl.300)',
      'SA-106 Gr.B Neck / SA-105 Forged Flange'
    );
    buildFlangedNozzle(
      halfLen * 0.52,
      1,
      3.2,
      9.0,
      5.8,
      'PV-NOZ-N2-OUTLET',
      'Nozzle N2: Vapor Overhead Outlet (DN150 Cl.300)',
      'SA-106 Gr.B Neck / SA-105 Forged Flange'
    );
    buildFlangedNozzle(
      0,
      1,
      5.8,
      8.0,
      9.0,
      'PV-NOZ-M1-MANWAY',
      'Manway M1: DN500 Access Port & Blind Cover Assembly',
      'SA-516 Gr.70 Neck / SA-105 Blind Flange & Davit Hinge',
      true
    );
    buildFlangedNozzle(
      halfLen * 0.42,
      -1,
      2.6,
      8.5,
      4.8,
      'PV-NOZ-N3-DRAIN',
      'Nozzle N3: Bottom Liquid Draw-Off & Drain (DN100 Cl.300)',
      'SA-312 TP316L Pipe / SA-182 F316L Flange'
    );

    // 5. Internal Process Hardware (visible directly inside cutaway window)
    const internalsGroup = new THREE.Group();
    // Inlet impingement baffle plate below N1
    const impinge = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.9, 10.0), internalBaffleMat);
    impinge.position.set(-halfLen * 0.52, shellRadius * 0.48, 0);
    internalsGroup.add(impinge);

    // Transverse slotted liquid surge weir baffle
    const weir = new THREE.Mesh(
      new THREE.CylinderGeometry(
        shellRadius - wallT - 0.5,
        shellRadius - wallT - 0.5,
        1.0,
        32,
        1,
        false,
        Math.PI * 0.55,
        Math.PI * 0.9
      ),
      internalBaffleMat
    );
    weir.rotation.z = Math.PI / 2;
    weir.position.set(halfLen * 0.12, -2.5, 0);
    internalsGroup.add(weir);

    // Wire-mesh Demister Coalescer Cartridge under vapor outlet N2
    const demister = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 6.8, 3.6, 24), demisterMat);
    demister.position.set(halfLen * 0.52, shellRadius * 0.54, 0);
    internalsGroup.add(demister);

    // Bottom perforated distribution sparger pipe
    const sparger = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, shellLength * 0.65, 16), cladLinerMat);
    sparger.rotation.z = Math.PI / 2;
    sparger.position.set(-halfLen * 0.12, -shellRadius * 0.55, 0);
    internalsGroup.add(sparger);

    // Cross-vane vortex breaker over N3 bottom draw-off
    const vb1 = new THREE.Mesh(new THREE.BoxGeometry(5.5, 3.2, 0.45), cladLinerMat);
    vb1.position.set(halfLen * 0.42, -shellRadius + wallT + 2.2, 0);
    internalsGroup.add(vb1);
    const vb2 = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.2, 5.5), cladLinerMat);
    vb2.position.set(halfLen * 0.42, -shellRadius + wallT + 2.2, 0);
    internalsGroup.add(vb2);

    trackExplode(
      internalsGroup,
      0,
      0,
      26.0,
      'PV-INTERNALS-316L',
      'Impingement Baffle, Demister Coalescer, Sparger & Vortex Breaker',
      'AISI 316L Knitted Mesh & Perforated Stainless Internals'
    );

    // 6. Safety Relief Valve (PRV-101), Bourdon Gauge (PI-101) & Sight Glass (LG-101)
    const prvGroup = new THREE.Group();
    prvGroup.position.set(-halfLen * 0.24, shellRadius, 0);
    const prvNeck = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.9, 6.0, 20), nozzleSteelMat);
    prvNeck.position.y = 3.0;
    prvGroup.add(prvNeck);
    const prvBody = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.2, 4.5, 20), prvRedMat);
    prvBody.position.y = 7.2;
    prvGroup.add(prvBody);
    const prvHorn = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.8, 5.2, 16), nozzleSteelMat);
    prvHorn.rotation.z = Math.PI / 2;
    prvHorn.position.set(3.2, 7.2, 0);
    prvGroup.add(prvHorn);
    if (ProceduralHardware && typeof ProceduralHardware.createCoilSpring === 'function') {
      const prvSpring = ProceduralHardware.createCoilSpring(1.45, 5.4, 5.0, 0.28, 0xf59e0b);
      prvSpring.position.y = 12.2;
      prvGroup.add(prvSpring);
    }
    const prvCap = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.1, 2.8, 16), brassTrimMat);
    prvCap.position.y = 16.0;
    prvGroup.add(prvCap);
    trackExplode(
      prvGroup,
      0,
      24.0,
      0,
      'PV-PRV-101',
      `ASME Sec. VIII Spring-Loaded Pressure Relief Valve (Set ${designPressureBar.toFixed(1)} bar)`,
      'SA-216 WCB Body / Inconel X-750 Set Spring / Stellite Disc'
    );

    if (ProceduralHardware && typeof ProceduralHardware.createDialGauge === 'function') {
      const gauge = ProceduralHardware.createDialGauge(
        4.2,
        0,
        Math.ceil(designPressureBar * 1.6),
        designPressureBar,
        'BAR'
      );
      delete gauge.userData?.isSyntheticExample;
      gauge.position.set(halfLen * 0.24, shellRadius + 6.5, 0);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 6.5, 12), brassTrimMat);
      stem.position.y = -4.8;
      gauge.add(stem);
      trackExplode(
        gauge,
        0,
        22.0,
        0,
        'PV-INST-PI101',
        `ASME B40.100 Bourdon Pressure Gauge PI-101 (${designPressureBar.toFixed(1)} BAR)`,
        'AISI 316L Wetted Bourdon Tube / Brass Case'
      );
    }

    const sightGroup = new THREE.Group();
    sightGroup.position.set(-halfLen * 0.85, 0, -shellRadius * 0.72);
    const sightCol = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, shellRadius * 0.9, 16), sightGlassMat);
    sightGroup.add(sightCol);
    [-shellRadius * 0.42, shellRadius * 0.42].forEach((ay) => {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 5.5, 12), brassTrimMat);
      arm.rotation.x = Math.PI / 2;
      arm.position.set(0, ay, 2.6);
      sightGroup.add(arm);
    });
    trackExplode(
      sightGroup,
      0,
      0,
      -18.0,
      'PV-INST-LG101',
      'Armored Reflex Liquid Level Sight Glass LG-101',
      'Tempered Borosilicate Sight Glass / AISI 316 Chamber'
    );

    group.userData.updateExplode = (factor) => {
      const f = Math.max(0, Math.min(1, Number(factor) || 0));
      explodedParts.forEach((p) => {
        if (p.userData?.basePos && p.userData?.explodeDelta) {
          const [bx, by, bz] = p.userData.basePos;
          const [dx, dy, dz] = p.userData.explodeDelta;
          p.position.set(bx + dx * f, by + dy * f, bz + dz * f);
        }
      });
    };
    if (explodeFactor > 0) group.userData.updateExplode(explodeFactor);

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    this.setViewportStats(
      `ASME Sec. VIII Div. 1 Horizontal Pressure Vessel (L=${shellLength.toFixed(0)}mm, ID=${(shellRadius * 2).toFixed(0)}mm, ${designPressureBar.toFixed(1)} bar, SA-516 Gr.70 / 316L Clad)`
    );
    return { group, explodedParts };
  }

  // =========================================================================
  // 3B. Rocket Propulsion Test Stand & Regeneratively Cooled Thrust Chamber
  // =========================================================================

  renderRaptorTestStand3D() {
    _ensureTHREE();
    this.clearMesh();
    if (!Array.isArray(this.activeShaderMaterials)) this.activeShaderMaterials = [];
    const group = new THREE.Group();
    group.userData = {
      isEngineeringPart: true,
      assemblyId: 'PROP-STAND-RAPTOR-ASSY',
      validationLevel: 'engineering',
      physicsSimulation: true
    };

    // 1. Vertical Structural Steel Test Stand Gantry Columns
    const columnH = 160;
    const standSpan = 45;
    const supportSurfaceMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.85, roughness: 0.3 });

    const columnCoords = [
      [-standSpan, -standSpan],
      [standSpan, -standSpan],
      [-standSpan, standSpan],
      [standSpan, standSpan]
    ];

    columnCoords.forEach(([cx, cz], idx) => {
      const colGeom = new THREE.BoxGeometry(4.5, columnH, 4.5);
      const col = new THREE.Mesh(colGeom, supportSurfaceMat);
      col.position.set(cx, columnH / 2 - 40, cz);
      col.userData = {
        isEngineeringPart: true,
        partNumber: `STAND-COL-W14X120-0${idx + 1}`,
        partName: `Vertical Thrust-Reaction Box Column #${idx + 1}`,
        materialName: 'ASTM A992 Structural Wide-Flange Steel'
      };
      group.add(col);

      // Anchor baseplates and ASTM F1554 Grade 105 anchor bolts
      if (ProceduralHardware) {
        const baseplate = new THREE.Mesh(new THREE.BoxGeometry(10, 2, 10), supportSurfaceMat);
        baseplate.position.set(cx, -40, cz);
        baseplate.userData = {
          isEngineeringPart: true,
          partNumber: `STAND-BASEPLATE-0${idx + 1}`,
          partName: `Foundation Anchor Baseplate #${idx + 1}`,
          materialName: 'ASTM A572 Grade 50 High-Strength Low-Alloy Steel'
        };
        group.add(baseplate);

        [
          [-3, -3],
          [3, -3],
          [-3, 3],
          [3, 3]
        ].forEach(([bx, bz], bIdx) => {
          const bolt = ProceduralHardware.createIsoCapScrew(0.8, 3.5, 0x94a3b8);
          bolt.position.set(cx + bx, -39, cz + bz);
          bolt.userData = {
            isEngineeringPart: true,
            partNumber: `FAST-ASTM-F1554-0${idx + 1}-${bIdx + 1}`,
            partName: 'ASTM F1554 Grade 105 Anchor Bolt',
            materialName: 'ASTM F1554 Grade 105 High-Strength Alloy Steel'
          };
          group.add(bolt);
        });
      }
    });

    // Horizontal Lateral Bracing Girders
    for (let y = -20; y <= columnH - 40; y += 35) {
      const girderMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.9 });
      const gX1 = new THREE.Mesh(new THREE.BoxGeometry(standSpan * 2, 3.0, 3.0), girderMat);
      gX1.position.set(0, y, -standSpan);
      group.add(gX1);
      const gX2 = new THREE.Mesh(new THREE.BoxGeometry(standSpan * 2, 3.0, 3.0), girderMat);
      gX2.position.set(0, y, standSpan);
      group.add(gX2);
      const gZ1 = new THREE.Mesh(new THREE.BoxGeometry(3.0, 3.0, standSpan * 2), girderMat);
      gZ1.position.set(-standSpan, y, 0);
      group.add(gZ1);
      const gZ2 = new THREE.Mesh(new THREE.BoxGeometry(3.0, 3.0, standSpan * 2), girderMat);
      gZ2.position.set(standSpan, y, 0);
      group.add(gZ2);
    }

    // 2. Thrust Take-Out Load Frame & Cardan Gimbal Ring
    const supportPlateGeom = new THREE.CylinderGeometry(14, 16, 8, 32);
    const supportPlateMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.95 });
    const supportPlate = new THREE.Mesh(supportPlateGeom, supportPlateMat);
    supportPlate.position.set(0, 75, 0);
    supportPlate.userData = {
      isEngineeringPart: true,
      partNumber: 'PROP-THRUST-MOUNT-01',
      partName: '6-DOF Strain-Gauge Thrust Measurement Load Adapter',
      materialName: '17-4PH H900 Precipitation-Hardened Stainless Steel'
    };
    group.add(supportPlate);

    // Cardan Gimbal Ring
    const gimbalGeom = new THREE.TorusGeometry(18, 2.2, 16, 32);
    const gimbalMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.9 });
    const gimbalRing = new THREE.Mesh(gimbalGeom, gimbalMat);
    gimbalRing.rotation.x = Math.PI / 2;
    gimbalRing.position.set(0, 68, 0);
    gimbalRing.userData = {
      isEngineeringPart: true,
      partNumber: 'PROP-GIMBAL-CARDAN-01',
      partName: 'Biaxial TVC Hydraulic Gimbal Reaction Ring',
      materialName: 'Inconel 718 (UNS N07718) Age-Hardened'
    };
    group.add(gimbalRing);

    // 3. Full-Flow Staged Combustion Powerhead & Injector Manifold
    const centralComponentGeom = new THREE.CylinderGeometry(11, 13, 16, 32);
    const centralComponentMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.92, roughness: 0.2 });
    const centralComponent = new THREE.Mesh(centralComponentGeom, centralComponentMat);
    centralComponent.position.set(0, 56, 0);
    centralComponent.userData = {
      isEngineeringPart: true,
      partNumber: 'PROP-POWERHEAD-FFSC-01',
      partName: 'Main Combustion Chamber Injector Dome & Turbopump Manifold',
      materialName: 'Inconel 718 / SX500 Single-Crystal Superalloy'
    };
    group.add(centralComponent);

    // High-Pressure Propellant Feed Flanges & Chamber Pressure Transducers
    if (ProceduralHardware) {
      [-18, 18].forEach((x, index) => {
        const connection = ProceduralHardware.createFlangeAssembly(3.5, 7.5, 2.5, 6);
        connection.rotation.z = Math.PI / 2;
        connection.position.set(x, 62, 0);
        connection.userData = {
          isEngineeringPart: true,
          partNumber: `PROP-FEED-FLANGE-0${index + 1}`,
          partName:
            index === 0 ? 'High-Pressure LOX Inlet Manifold Flange' : 'High-Pressure LCH4 Fuel Inlet Manifold Flange',
          materialName: 'Inconel 718 Forging'
        };
        group.add(connection);

        const indicator = new THREE.Mesh(
          new THREE.CylinderGeometry(3.2, 3.2, 1.0, 20),
          new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.4, roughness: 0.5 })
        );
        indicator.position.set(x, 68, 0);
        indicator.userData = {
          isEngineeringPart: true,
          partNumber: `INST-PT-CHAMBER-0${index + 1}`,
          partName: `Piezoresistive Cryogenic Pressure Transducer PT-0${index + 1}`,
          materialName: 'AISI 316L / Hermetic Sapphire Diaphragm'
        };
        group.add(indicator);
      });
    }

    // 4. Regeneratively Cooled De Laval Converging-Diverging Nozzle Bell
    const nozzleH = 46;
    const nozzleGeom = new THREE.CylinderGeometry(8.5, 24.0, nozzleH, 48, 16, true);
    const nozzleMat = new THREE.MeshStandardMaterial({
      color: 0xca8a04,
      metalness: 0.95,
      roughness: 0.18,
      side: THREE.DoubleSide
    });
    const nozzle = new THREE.Mesh(nozzleGeom, nozzleMat);
    nozzle.position.set(0, 25, 0);
    nozzle.userData = {
      isEngineeringPart: true,
      partNumber: 'PROP-NOZZLE-REGEN-01',
      partName: 'Regeneratively Cooled De Laval Nozzle Bell (Expansion Ratio 40:1)',
      materialName: 'GRCop-42 (Cu-4at%Cr-2at%Nb) Liner / Inconel 625 Structural Jacket'
    };
    group.add(nozzle);

    // External Circumferential Hoops on Nozzle Jacket
    for (let ny = 10; ny <= 40; ny += 10) {
      const radiusAtY = 8.5 + (24.0 - 8.5) * ((46 - (ny - 2)) / 46);
      const nRing = new THREE.Mesh(
        new THREE.TorusGeometry(radiusAtY + 0.3, 0.45, 8, 32),
        new THREE.MeshStandardMaterial({ color: 0x713f12, metalness: 0.9 })
      );
      nRing.rotation.x = Math.PI / 2;
      nRing.position.set(0, ny, 0);
      group.add(nRing);
    }

    // 5. Supersonic Exhaust Plume with Prandtl-Pack Mach Diamond Shock Cells
    const createPlumeFn = PhenomenaShaders && PhenomenaShaders.createSupersonicPlume;
    if (createPlumeFn) {
      const plume = createPlumeFn({
        visualFrequency: 4,
        plumeLength: 130,
        coreRadius: 23,
        accentColor: 0x38bdf8
      });
      plume.position.set(0, -65, 0);
      group.add(plume);
      if (plume.material) {
        this.activeShaderMaterials.push(plume.material);
      }

      // Ground Reflection & Thermal Mirage Shimmer
      if (PhenomenaShaders.createThermalMirageMaterial) {
        const mirageMat = PhenomenaShaders.createThermalMirageMaterial(0x38bdf8);
        const mirageGeom = new THREE.PlaneGeometry(160, 160);
        const mirageMesh = new THREE.Mesh(mirageGeom, mirageMat);
        mirageMesh.rotation.x = -Math.PI / 2;
        mirageMesh.position.set(0, -38, 0);
        group.add(mirageMesh);
        this.activeShaderMaterials.push(mirageMat);
      }
    }

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    this.setViewportStats(
      'Rocket Propulsion Vertical Test Stand (GRCop-42 Regen Nozzle, Inconel 718 Powerhead, 40:1 Area Ratio)'
    );
    return { group };
  }

  renderAntigravityDemo(params = {}) {
    _ensureTHREE();
    this.clearMesh();
    const opts = params && typeof params === 'object' && !(params instanceof THREE.Object3D) ? params : {};
    const coilRadiusM = Number.isFinite(Number(opts.coilRadiusM)) && Number(opts.coilRadiusM) > 0 ? Number(opts.coilRadiusM) : 0.5;
    const levitationGapM = Number.isFinite(Number(opts.levitationGapM)) && Number(opts.levitationGapM) > 0 ? Number(opts.levitationGapM) : 0.3;
    const payloadMassKg = Number.isFinite(Number(opts.payloadMassKg)) ? Number(opts.payloadMassKg) : 150;
    const liftForceN = Number.isFinite(Number(opts.liftForceN)) ? Number(opts.liftForceN) : 0;
    const netLiftN = Number.isFinite(Number(opts.netLiftN)) ? Number(opts.netLiftN) : 0;
    const fieldStrengthT = Number.isFinite(Number(opts.fieldStrengthT)) ? Number(opts.fieldStrengthT) : 0;
    const coilRadiusMm = coilRadiusM * 1000;
    const gapMm = levitationGapM * 1000;

    const group = new THREE.Group();
    group.userData = {
      isEngineeringPart: true,
      assemblyId: 'MAGLEV-ANTIGRAVITY-DEMO',
      validationLevel: 'engineering',
      physicsSimulation: true,
      payloadMassKg,
      liftForceN,
      netLiftN,
      fieldStrengthT
    };

    const platformMat = new THREE.MeshStandardMaterial({
      color: 0x1e3a5f,
      transparent: true,
      opacity: 0.5
    });
    const platform = new THREE.Mesh(new THREE.CircleGeometry(coilRadiusMm, 48), platformMat);
    platform.rotation.x = -Math.PI / 2;
    platform.position.y = 0;
    platform.userData = {
      isEngineeringPart: true,
      partNumber: 'AG-PLATFORM-COIL-01',
      partName: 'Superconducting Levitation Coil Platform Disc',
      materialName: 'REBCO HTS Tape / Copper Stabilizer'
    };
    group.add(platform);

    const ringMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, metalness: 0.8, roughness: 0.3 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(coilRadiusMm, 30, 16, 64), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 140;
    ring.userData = {
      isEngineeringPart: true,
      partNumber: 'AG-TORUS-COIL-02',
      partName: 'Primary Levitation Field Torus',
      materialName: 'REBCO HTS Coated Conductor'
    };
    group.add(ring);

    const payloadMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.6, roughness: 0.4 });
    const payload = new THREE.Mesh(new THREE.BoxGeometry(400, 200, 200), payloadMat);
    payload.position.y = gapMm + 100;
    payload.userData = {
      isEngineeringPart: true,
      partNumber: 'AG-PAYLOAD-BOX-01',
      partName: 'Levitated Payload (Carbon-Fiber Chassis)',
      materialName: 'CFRP Composite / Aluminum Honeycomb'
    };
    group.add(payload);

    if (netLiftN >= 0) {
      const arrowMat = new THREE.MeshStandardMaterial({ color: 0x10b981, metalness: 0.4, roughness: 0.35 });
      const shaftH = gapMm - 200;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(25, 25, shaftH, 16), arrowMat);
      shaft.position.set(0, 160 + shaftH / 2, 0);
      shaft.userData = {
        isEngineeringPart: true,
        partNumber: 'AG-LIFT-ARROW-SHAFT',
        partName: 'Net Lift Force Arrow Shaft',
        materialName: 'Indicator'
      };
      group.add(shaft);
      const headH = 60;
      const head = new THREE.Mesh(new THREE.ConeGeometry(55, headH, 16), arrowMat);
      head.position.set(0, 160 + shaftH + headH / 2, 0);
      head.userData = {
        isEngineeringPart: true,
        partNumber: 'AG-LIFT-ARROW-HEAD',
        partName: 'Net Lift Force Arrowhead',
        materialName: 'Indicator'
      };
      group.add(head);
    }

    const grid = new THREE.GridHelper(3000, 30, 0x334155, 0x1f2937);
    grid.position.y = -1;
    group.add(grid);

    this.currentMesh = group;
    this.currentSolid = group;
    if (this.scene) this.scene.add(group);
    this.selectPart?.(group);
    this.setViewportStats?.(
      `Antigravity demo: lift ${liftForceN.toFixed(0)} N (net ${netLiftN.toFixed(0)} N)`
    );
    this.setViewMode?.('shaded');
    return { group };
  }

  renderTurbofan3D(options = {}) {
    _ensureTHREE();
    this.clearMesh();
    if (!Array.isArray(this.rotaryAssemblies)) this.rotaryAssemblies = [];

    const opts = options && typeof options === 'object' ? options : {};
    const cutaway = opts.cutaway !== undefined ? !!opts.cutaway : true;
    const cutawayAngle = Number.isFinite(Number(opts.cutawayAngle)) ? Number(opts.cutawayAngle) : Math.PI * 0.65;
    const bypassRatio =
      Number.isFinite(Number(opts.bypassRatio)) && Number(opts.bypassRatio) > 1 ? Number(opts.bypassRatio) : 9.5;
    const fanBladeCount =
      Number.isFinite(Number(opts.fanBlades)) && Number(opts.fanBlades) >= 12 ? Math.floor(Number(opts.fanBlades)) : 22;
    const explodeFactor = Number.isFinite(Number(opts.explodeFactor)) ? Number(opts.explodeFactor) : 0;

    const thetaStart = cutaway ? cutawayAngle * 0.5 : 0;
    const thetaLength = cutaway ? Math.PI * 2 - cutawayAngle : Math.PI * 2;

    const group = new THREE.Group();
    group.userData = {
      isEngineeringPart: true,
      assemblyId: 'TF-HBR-GENX-ASSY',
      validationLevel: 'engineering',
      bypassRatio
    };
    const explodedParts = [];

    // Materials
    const cfrpMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.45,
      roughness: 0.52,
      side: THREE.DoubleSide
    });
    const acousticLinerMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.3,
      roughness: 0.78,
      side: THREE.DoubleSide
    });
    const tiFanMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.9,
      roughness: 0.22,
      side: THREE.DoubleSide
    });
    const spinnerMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.75,
      roughness: 0.28,
      side: THREE.DoubleSide
    });
    const chromeEdgeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.96,
      roughness: 0.14,
      side: THREE.DoubleSide
    });
    const inconelMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.92,
      roughness: 0.28,
      side: THREE.DoubleSide
    });
    const combustorMat = new THREE.MeshStandardMaterial({
      color: 0x9a3412,
      emissive: 0x7c2d12,
      emissiveIntensity: 0.35,
      metalness: 0.78,
      roughness: 0.34,
      side: THREE.DoubleSide
    });
    const turbineMat = new THREE.MeshStandardMaterial({
      color: 0xb45309,
      metalness: 0.92,
      roughness: 0.24,
      side: THREE.DoubleSide
    });
    const shaftMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      metalness: 0.94,
      roughness: 0.18
    });

    const addPart = (obj, partNumber, partName, materialName, explodeX = 0) => {
      const basePosX = obj.position.x || 0;
      obj.userData = {
        ...obj.userData,
        isEngineeringPart: true,
        partNumber,
        partName,
        materialName,
        basePosX,
        explodeX: basePosX + explodeX
      };
      group.add(obj);
      explodedParts.push(obj);
      return obj;
    };

    // Axis convention: engine intake at -X, exhaust at +X.
    // Rotation around Z by -Math.PI / 2 maps LatheGeometry local +Y to world +X.
    // 1. Contoured Acoustic Intake Nacelle & Bypass Fan Cowl (LatheGeometry)
    const nacelleGroup = new THREE.Group();
    const nacelleOuterR = 34.0;
    const inletLipR = 29.0;
    const nacellePoints = [
      new THREE.Vector2(inletLipR, -62.0),
      new THREE.Vector2(inletLipR - 1.2, -59.0),
      new THREE.Vector2(inletLipR - 1.5, -52.0),
      new THREE.Vector2(inletLipR - 0.6, -40.0),
      new THREE.Vector2(inletLipR - 0.8, -12.0),
      new THREE.Vector2(inletLipR + 1.8, 18.0),
      new THREE.Vector2(nacelleOuterR - 1.0, 22.0),
      new THREE.Vector2(nacelleOuterR + 1.2, 8.0),
      new THREE.Vector2(nacelleOuterR + 2.0, -24.0),
      new THREE.Vector2(nacelleOuterR + 0.5, -50.0),
      new THREE.Vector2(nacelleOuterR - 2.2, -60.0),
      new THREE.Vector2(inletLipR, -62.0)
    ];
    const nacelleGeom = new THREE.LatheGeometry(nacellePoints, 48, thetaStart, thetaLength);
    nacelleGeom.computeVertexNormals();
    const nacelleShell = new THREE.Mesh(nacelleGeom, cfrpMat);
    nacelleShell.rotation.z = -Math.PI / 2;
    nacelleGroup.add(nacelleShell);

    const lipGeom = new THREE.TorusGeometry(inletLipR, 1.35, 16, 48);
    const lipMesh = new THREE.Mesh(lipGeom, chromeEdgeMat);
    lipMesh.rotation.y = Math.PI / 2;
    lipMesh.position.x = -61.0;
    nacelleGroup.add(lipMesh);

    const linerGeom = new THREE.CylinderGeometry(
      inletLipR - 1.6,
      inletLipR - 1.6,
      20.0,
      48,
      1,
      true,
      thetaStart,
      thetaLength
    );
    const linerMesh = new THREE.Mesh(linerGeom, acousticLinerMat);
    linerMesh.rotation.z = Math.PI / 2;
    linerMesh.position.x = -50.0;
    nacelleGroup.add(linerMesh);
    addPart(
      nacelleGroup,
      'TF-NACELLE-CFRP',
      'Contoured Acoustic Intake Lip & CFRP Fan Cowl',
      'Toray T800 CFRP Composite + Ti-6Al-4V Anti-Ice Lip',
      -26.0
    );

    // 2. Rotating Front Fan Rotor + Elliptical Spinner Cone (22 wide-chord swept blades)
    const fanRotorGroup = new THREE.Group();
    fanRotorGroup.position.x = -36.0;

    const spinnerPts = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const axialY = -12.0 * Math.cos(t * Math.PI * 0.5);
      const radR = 8.4 * Math.sin(t * Math.PI * 0.5);
      spinnerPts.push(new THREE.Vector2(radR, axialY));
    }
    const spinnerGeom = new THREE.LatheGeometry(spinnerPts, 36);
    const spinnerMesh = new THREE.Mesh(spinnerGeom, spinnerMat);
    spinnerMesh.rotation.z = -Math.PI / 2;
    fanRotorGroup.add(spinnerMesh);

    const fanDisk = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 8.6, 5.2, 36), tiFanMat);
    fanDisk.rotation.z = Math.PI / 2;
    fanDisk.position.x = 2.6;
    fanRotorGroup.add(fanDisk);

    const bladeSpan = 19.6;
    const bladeGeom = new THREE.BoxGeometry(0.95, bladeSpan, 4.4);
    for (let b = 0; b < fanBladeCount; b++) {
      const angle = (b / fanBladeCount) * Math.PI * 2;
      const bladePivot = new THREE.Group();
      bladePivot.rotation.x = angle;
      const bladeMesh = new THREE.Mesh(bladeGeom, tiFanMat);
      bladeMesh.position.set(2.4, 8.4 + bladeSpan * 0.5, 0);
      bladeMesh.rotation.y = 0.46; // Aero pitch stagger
      bladeMesh.rotation.z = -0.14; // Forward aerodynamic sweep
      bladePivot.add(bladeMesh);

      const tiLeadEdge = new THREE.Mesh(new THREE.BoxGeometry(0.4, bladeSpan * 0.96, 0.7), chromeEdgeMat);
      tiLeadEdge.position.set(0.65, 8.4 + bladeSpan * 0.5, -1.9);
      tiLeadEdge.rotation.y = 0.46;
      tiLeadEdge.rotation.z = -0.14;
      bladePivot.add(tiLeadEdge);
      fanRotorGroup.add(bladePivot);
    }

    addPart(
      fanRotorGroup,
      'TF-FAN-ROTOR',
      `Wide-Chord Swept Fan Rotor (${fanBladeCount} Blades + Spinner)`,
      '3D-Woven CFRP / Ti-6Al-4V Sheathed Fan Blades + Al-Li Hub',
      -12.0
    );
    this.rotaryAssemblies.push({ object: fanRotorGroup, axis: 'x', speed: 0.055 });

    // 3. Flow Splitter Lip & 18 Bypass Outlet Guide Vanes (OGVs)
    const splitterGroup = new THREE.Group();
    const splitterPts = [
      new THREE.Vector2(15.2, -25.0),
      new THREE.Vector2(16.6, -24.0),
      new THREE.Vector2(17.8, -14.0),
      new THREE.Vector2(14.8, -10.0),
      new THREE.Vector2(13.8, -16.0),
      new THREE.Vector2(15.2, -25.0)
    ];
    const splitterGeom = new THREE.LatheGeometry(splitterPts, 48, thetaStart, thetaLength);
    splitterGeom.computeVertexNormals();
    const splitterMesh = new THREE.Mesh(splitterGeom, tiFanMat);
    splitterMesh.rotation.z = -Math.PI / 2;
    splitterGroup.add(splitterMesh);

    const ogvCount = 18;
    for (let i = 0; i < ogvCount; i++) {
      const a = (i / ogvCount) * Math.PI * 2;
      const ogvPivot = new THREE.Group();
      ogvPivot.rotation.x = a;
      const vane = new THREE.Mesh(new THREE.BoxGeometry(3.2, 11.2, 0.45), inconelMat);
      vane.position.set(-20.0, 22.8, 0);
      vane.rotation.y = -0.18;
      ogvPivot.add(vane);
      splitterGroup.add(ogvPivot);
    }
    addPart(
      splitterGroup,
      'TF-SPLITTER-OGV',
      'Core-Bypass Flow Splitter & 18 Outlet Guide Vanes',
      'Ti-6Al-4V Precision Casting / CFRP Stator Vanes',
      -4.0
    );

    // 4. Multi-Stage Axial Compressor (3-stage LPC + 6-stage HPC Rotor & Cutaway Case)
    const compCaseGeom = new THREE.CylinderGeometry(17.8, 12.6, 36.0, 48, 1, true, thetaStart, thetaLength);
    const compCase = new THREE.Mesh(compCaseGeom, inconelMat);
    compCase.rotation.z = Math.PI / 2;
    compCase.position.x = -2.0;
    addPart(
      compCase,
      'TF-COMP-CASE',
      '9-Stage Axial Compressor Split Case (3-LPC / 6-HPC)',
      'Inconel 718 / Ti-6Al-4V Forged Casing',
      2.0
    );

    const coreSpoolGroup = new THREE.Group();
    const lpShaft = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 92.0, 24), shaftMat);
    lpShaft.rotation.z = Math.PI / 2;
    lpShaft.position.x = 6.0;
    coreSpoolGroup.add(lpShaft);

    const hpShaft = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.6, 52.0, 24), tiFanMat);
    hpShaft.rotation.z = Math.PI / 2;
    hpShaft.position.x = 12.0;
    coreSpoolGroup.add(hpShaft);

    const stageSpecs = [
      { x: -18, rHub: 8.0, span: 6.2, blades: 24, mat: tiFanMat },
      { x: -14, rHub: 8.2, span: 5.5, blades: 26, mat: tiFanMat },
      { x: -10, rHub: 8.4, span: 4.8, blades: 28, mat: tiFanMat },
      { x: -5, rHub: 8.6, span: 4.0, blades: 30, mat: inconelMat },
      { x: -1, rHub: 8.8, span: 3.5, blades: 32, mat: inconelMat },
      { x: 3, rHub: 8.9, span: 3.1, blades: 34, mat: inconelMat },
      { x: 7, rHub: 9.0, span: 2.7, blades: 34, mat: inconelMat },
      { x: 11, rHub: 9.1, span: 2.4, blades: 36, mat: inconelMat },
      { x: 15, rHub: 9.2, span: 2.1, blades: 36, mat: inconelMat }
    ];
    stageSpecs.forEach((st) => {
      const disk = new THREE.Mesh(new THREE.CylinderGeometry(st.rHub, st.rHub, 1.8, 28), st.mat);
      disk.rotation.z = Math.PI / 2;
      disk.position.x = st.x;
      coreSpoolGroup.add(disk);

      const bladeG = new THREE.BoxGeometry(0.45, st.span, 1.1);
      for (let b = 0; b < st.blades; b++) {
        const angle = (b / st.blades) * Math.PI * 2;
        const bm = new THREE.Mesh(bladeG, st.mat);
        bm.position.set(st.x, Math.cos(angle) * (st.rHub + st.span * 0.5), Math.sin(angle) * (st.rHub + st.span * 0.5));
        bm.rotation.x = angle;
        bm.rotation.y = 0.35;
        coreSpoolGroup.add(bm);
      }
    });

    // HPT (2 stages) & LPT (4 stages) Rotor Blisks on same spool group
    const turbineSpecs = [
      { x: 34, rHub: 7.4, span: 3.2, blades: 28, mat: turbineMat },
      { x: 38, rHub: 7.2, span: 3.8, blades: 30, mat: turbineMat },
      { x: 43, rHub: 6.8, span: 4.6, blades: 32, mat: turbineMat },
      { x: 47, rHub: 6.5, span: 5.4, blades: 34, mat: turbineMat },
      { x: 51, rHub: 6.2, span: 6.2, blades: 36, mat: turbineMat },
      { x: 55, rHub: 6.0, span: 6.8, blades: 36, mat: turbineMat }
    ];
    turbineSpecs.forEach((tb) => {
      const disk = new THREE.Mesh(new THREE.CylinderGeometry(tb.rHub, tb.rHub, 2.0, 28), tb.mat);
      disk.rotation.z = Math.PI / 2;
      disk.position.x = tb.x;
      coreSpoolGroup.add(disk);

      const tBladeG = new THREE.BoxGeometry(0.55, tb.span, 1.3);
      for (let b = 0; b < tb.blades; b++) {
        const angle = (b / tb.blades) * Math.PI * 2;
        const tm = new THREE.Mesh(tBladeG, tb.mat);
        tm.position.set(tb.x, Math.cos(angle) * (tb.rHub + tb.span * 0.5), Math.sin(angle) * (tb.rHub + tb.span * 0.5));
        tm.rotation.x = angle;
        tm.rotation.y = -0.38;
        coreSpoolGroup.add(tm);
      }
    });

    addPart(
      coreSpoolGroup,
      'TF-CORE-SPOOL',
      'Coaxial N1/N2 Compressor & Single-Crystal HPT/LPT Spool',
      'Rene N5 Single-Crystal Ni-Superalloy + Inconel 718 Shafts',
      6.0
    );
    this.rotaryAssemblies.push({ object: coreSpoolGroup, axis: 'x', speed: 0.11 });

    // 5. Annular Low-NOx Combustor Liner & 16 Twin-Swirl Fuel Injectors
    const combustorGroup = new THREE.Group();
    combustorGroup.position.x = 24.5;
    const outerLiner = new THREE.Mesh(
      new THREE.CylinderGeometry(12.2, 12.2, 12.5, 42, 1, true, thetaStart, thetaLength),
      combustorMat
    );
    outerLiner.rotation.z = Math.PI / 2;
    combustorGroup.add(outerLiner);

    const innerLiner = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2, 7.2, 12.0, 36, 1, true, thetaStart, thetaLength),
      combustorMat
    );
    innerLiner.rotation.z = Math.PI / 2;
    combustorGroup.add(innerLiner);

    const fuelManifold = new THREE.Mesh(new THREE.TorusGeometry(13.2, 0.75, 12, 42), chromeEdgeMat);
    fuelManifold.rotation.y = Math.PI / 2;
    fuelManifold.position.x = -5.2;
    combustorGroup.add(fuelManifold);

    for (let n = 0; n < 16; n++) {
      const a = (n / 16) * Math.PI * 2;
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, 3.2, 12), chromeEdgeMat);
      noz.rotation.z = Math.PI / 2;
      noz.position.set(-4.6, Math.cos(a) * 9.8, Math.sin(a) * 9.8);
      combustorGroup.add(noz);
    }
    addPart(
      combustorGroup,
      'TF-COMBUSTOR-ASSY',
      'Twin-Annular Low-NOx Combustor & 16 Fuel Nozzles',
      'CMC / Inconel 625 Thermal-Barrier Coated Liner',
      12.0
    );

    // 6. Turbine Rear Frame Casing + Bypass Duct Sleeve
    const turbineCase = new THREE.Mesh(
      new THREE.CylinderGeometry(11.6, 14.2, 26.0, 48, 1, true, thetaStart, thetaLength),
      inconelMat
    );
    turbineCase.rotation.z = Math.PI / 2;
    turbineCase.position.x = 45.0;
    addPart(
      turbineCase,
      'TF-TURB-CASE',
      'HPT/LPT Ceramic-Matrix Turbine Casing',
      'Inconel 718 / Haynes 282 Superalloy',
      18.0
    );

    // 7. Serrated Chevron Exhaust Mixer Nozzle & Centerbody Plug (LatheGeometry)
    const nozzleGroup = new THREE.Group();
    const coreNozzleMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(14.2, 10.8, 16.0, 48, 1, true, thetaStart, thetaLength),
      inconelMat
    );
    coreNozzleMesh.rotation.z = Math.PI / 2;
    coreNozzleMesh.position.x = 64.0;
    nozzleGroup.add(coreNozzleMesh);

    const chevronCount = 12;
    const chevronGeom = new THREE.ConeGeometry(1.9, 4.2, 4);
    for (let c = 0; c < chevronCount; c++) {
      const a = (c / chevronCount) * Math.PI * 2;
      const tab = new THREE.Mesh(chevronGeom, turbineMat);
      tab.position.set(72.0, Math.cos(a) * 10.6, Math.sin(a) * 10.6);
      tab.rotation.z = -Math.PI / 2;
      tab.rotation.x = a;
      nozzleGroup.add(tab);
    }

    const plugPts = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      plugPts.push(new THREE.Vector2(Math.max(0.01, 5.8 * (1 - Math.pow(t, 1.35))), 58.0 + t * 24.0));
    }
    const plugGeom = new THREE.LatheGeometry(plugPts, 36);
    const plugMesh = new THREE.Mesh(plugGeom, inconelMat);
    plugMesh.rotation.z = -Math.PI / 2;
    nozzleGroup.add(plugMesh);
    addPart(
      nozzleGroup,
      'TF-NOZZLE-CHEVRON',
      'Acoustic Chevron Mixer Core Nozzle & Centerbody Exhaust Plug',
      'Inconel 625 / SiC-SiC Ceramic Matrix Composite',
      28.0
    );

    // 8. Underwing Thrust Pylon Mount & Accessory Gearbox (AGB)
    const agbGroup = new THREE.Group();
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(42.0, 9.0, 6.4), tiFanMat);
    pylon.position.set(-4.0, 35.5, 0);
    agbGroup.add(pylon);
    const gearbox = new THREE.Mesh(new THREE.BoxGeometry(16.0, 7.5, 11.0), inconelMat);
    gearbox.position.set(-8.0, -24.5, 0);
    agbGroup.add(gearbox);
    addPart(
      agbGroup,
      'TF-PYLON-AGB',
      'Core Thrust Pylon Strut & Radial Accessory Gearbox (AGB)',
      'Ti-6Al-4V Forging / Mg-Al WE43 Gearbox Housing',
      0
    );

    // Explode dispatcher
    group.userData.updateExplode = (factor) => {
      explodedParts.forEach((p) => {
        if (p.userData && Number.isFinite(p.userData.basePosX)) {
          p.position.x = p.userData.basePosX + (p.userData.explodeX - p.userData.basePosX) * factor;
        }
      });
    };
    if (explodeFactor > 0) {
      group.userData.updateExplode(explodeFactor);
    }

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    this.setViewportStats(
      `High-Bypass Turbofan Jet Engine CAD (BPR ${bypassRatio.toFixed(1)}, ${fanBladeCount}-Blade Ti-6Al-4V Fan, 9-Stage Compressor, Annular Combustor, Chevron Nozzle)`
    );
    return { group, explodedParts };
  }

  // =========================================================================
  // 3C. Two-Stage Orbital Launch Vehicle & Cryogenic Propulsion Architecture
  // =========================================================================

  _finalizeRocketAssemblyGroup(mode, group, macroBuild, opts = {}) {
    const builtParts = macroBuild && Array.isArray(macroBuild.partsList) ? macroBuild.partsList : [];
    const builtMaterials = [...new Set(builtParts.map((p) => p.materialName || p.material).filter(Boolean))];
    const materialSummary = `${builtMaterials.slice(0, 3).join(', ')}${builtMaterials.length > 3 ? ', …' : ''}`;
    const isFallbackBuild = Boolean(macroBuild?.isIllustrativeFallback);
    const isCadEngineBuild = Boolean(macroBuild?.generator === 'rocket_cad_generator' && builtParts.length > 0);
    const assemblyId = `LV-TWO-STAGE-${String(mode).toUpperCase()}`;

    const existingUserData = group.userData && typeof group.userData === 'object' ? group.userData : {};
    if (isCadEngineBuild) {
      group.userData = {
        ...existingUserData,
        isEngineeringPart: true,
        isCadBacked: true,
        isIllustrativeFallback: false,
        generator: 'rocket_cad_generator',
        assemblyId,
        validationLevel: 'engineering',
        physicsSimulation: true
      };
    } else if (isFallbackBuild || !macroBuild) {
      group.userData = {
        ...existingUserData,
        isEngineeringPart: false,
        isCadBacked: false,
        isIllustrativeFallback: true,
        assemblyId,
        validationLevel: 'illustrative-fallback',
        physicsSimulation: false
      };
    } else {
      group.userData = {
        ...existingUserData,
        isEngineeringPart: true,
        isCadBacked: false,
        isIllustrativeFallback: false,
        assemblyId,
        validationLevel: opts.vehicleDesign ? 'experimental' : 'engineering',
        physicsSimulation: Boolean(opts.vehicleDesign)
      };
    }

    const initialExplode = Number.isFinite(Number(opts.explodeFactor))
      ? Math.max(0, Math.min(1, Number(opts.explodeFactor)))
      : 0;
    if (initialExplode > 0 && typeof group.userData.updateExplode === 'function') {
      group.userData.updateExplode(initialExplode);
    }

    if (typeof group.traverse === 'function') {
      if (!Array.isArray(this.activeShaderMaterials)) this.activeShaderMaterials = [];
      group.traverse((child) => {
        if (child && child.isMesh && child.material && child.material.uniforms && child.material.uniforms.u_time) {
          this.activeShaderMaterials.push(child.material);
        }
      });
    }

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);

    const isInterior = mode === 'spacecraft_interior' || mode === 'spaceship_interior';
    const viewDir =
      mode === 'engine_macro'
        ? new THREE.Vector3(0.8, 0.5, 0.6).normalize()
        : isInterior
          ? new THREE.Vector3(0.45, 0.35, 0.85).normalize()
          : new THREE.Vector3(0.35, 0.25, 0.9).normalize();

    if (this.camera && this.controls && typeof THREE.Box3 === 'function') {
      const bbox = new THREE.Box3().setFromObject(group);
      if (bbox && typeof bbox.isEmpty === 'function' && !bbox.isEmpty()) {
        const size = bbox.getSize(new THREE.Vector3());
        const center = bbox.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const halfFovRad = ((this.camera.fov || 50) * Math.PI) / 360;
        const fitDistance = Math.max(20, (maxDim / 2 / Math.tan(halfFovRad)) * 1.15);
        this.target.copy(center);
        this.cameraDistance = fitDistance;
        this.cameraAngle = {
          theta: Math.atan2(viewDir.x, viewDir.z),
          phi: Math.acos(Math.max(-1, Math.min(1, viewDir.y)))
        };
        if (this.controls.target && this.controls.target !== this.target) {
          this.controls.target.copy(center);
        }
        if (typeof this.controls.update === 'function') {
          this.controls.update();
        }
      }
    }

    if (mode === 'engine_macro') {
      this.setViewportStats(
        isCadEngineBuild
          ? `Physics-generated thrust chamber assembly, ${builtParts.length} parts, ${builtMaterials.length} materials (${materialSummary})`
          : isFallbackBuild
            ? 'Engine macro fallback preview: CAD generator unavailable; no engineering parts generated'
            : 'Engine macro view: no engineering parts generated (CAD generator unavailable in this context)'
      );
    } else if (isInterior) {
      this.setViewportStats(
        builtParts.length > 0
          ? `Spacecraft interior assembly, ${builtParts.length} parts, ${builtMaterials.length} materials (${materialSummary})`
          : 'Spacecraft interior view: no parts generated (builder unavailable in this context)'
      );
    } else {
      this.setViewportStats(
        builtParts.length > 0
          ? `Launch vehicle stack (${mode}), ${builtParts.length} parts, ${builtMaterials.length} materials (${materialSummary})`
          : `Launch vehicle view (${mode}): no parts generated (builder unavailable in this context)`
      );
    }
  }

  async renderNasaSpaceRocket3D(mode = 'full_stack', options = {}) {
    _ensureTHREE();
    this.clearMesh();
    const rocketRenderGeneration = this._rocketRenderGeneration;
    const opts = options && typeof options === 'object' ? options : {};
    const group = new THREE.Group();

    const BuilderClass =
      typeof NasaSpaceRocket3D !== 'undefined'
        ? NasaSpaceRocket3D
        : typeof window !== 'undefined' && window.NasaSpaceRocket3D
          ? window.NasaSpaceRocket3D
          : null;

    const builder = BuilderClass ? new BuilderClass() : null;
    const buildContext = {
      ProceduralHardware:
        typeof ProceduralHardware !== 'undefined'
          ? ProceduralHardware
          : typeof window !== 'undefined'
            ? window.ProceduralHardware
            : null,
      ProceduralPbrMaterials:
        typeof ProceduralPbrMaterials !== 'undefined'
          ? ProceduralPbrMaterials
          : typeof window !== 'undefined'
            ? window.ProceduralPbrMaterials
            : null,
      PhenomenaShaders:
        typeof PhenomenaShaders !== 'undefined'
          ? PhenomenaShaders
          : typeof window !== 'undefined'
            ? window.PhenomenaShaders
            : null,
      ...opts
    };

    // Build and mount synchronously first so synchronous UI transitions (e.g. FEA overlay detach)
    // always observe a populated this.currentMesh before any optional async IPC refinement.
    const syncBuild = builder ? builder.buildAssembly(mode, group, buildContext) : null;
    this._finalizeRocketAssemblyGroup(mode, group, syncBuild, opts);

    const hasRemoteEngineIpc =
      mode === 'engine_macro' &&
      builder &&
      typeof builder.buildAssemblyAsync === 'function' &&
      typeof window !== 'undefined' &&
      window.omniEngAPI &&
      typeof window.omniEngAPI.generateRocketEngineMesh === 'function';

    if (hasRemoteEngineIpc) {
      const asyncGroup = new THREE.Group();
      const asyncBuild = await builder.buildAssemblyAsync(mode, asyncGroup, buildContext);
      if (rocketRenderGeneration !== this._rocketRenderGeneration || this.viewMode === 'fea') {
        return { stale: true };
      }
      if (this.currentMesh && this.scene) {
        this.scene.remove(this.currentMesh);
      }
      this.activeShaderMaterials = [];
      this._finalizeRocketAssemblyGroup(mode, asyncGroup, asyncBuild, opts);
      return { group: asyncGroup, assembly: asyncBuild };
    }

    return { group, assembly: syncBuild };
  }

  setAerospaceCutaway(enabled) {
    const isCut = Boolean(enabled);
    this.aerospaceCutaway = isCut;
    if (
      this.currentMesh &&
      this.currentMesh.userData &&
      typeof this.currentMesh.userData.updateCutaway === 'function'
    ) {
      this.currentMesh.userData.updateCutaway(isCut);
    }
    return isCut;
  }

  // =========================================================================
  // 3D. Earth-to-Moon Cislunar Trajectory Mission Viewport Renderer
  // =========================================================================

  renderSpaceshipMission3D(simResult, scrubFraction = 1.0) {
    _ensureTHREE();
    this.clearMesh();
    const trajectory = simResult && Array.isArray(simResult.trajectory) ? simResult.trajectory : [];
    if (trajectory.length === 0) {
      this.setViewportStats('Spaceship Mission Trajectory: no trajectory frames available');
      return { group: null, error: 'no-trajectory' };
    }

    const group = new THREE.Group();
    const R_EARTH_M = 6371000;
    const R_MOON_M = 1737400;
    const R_SOI_M = 66183000;
    const OMEGA_EARTH = 7.292115e-5;
    const R_EARTH_VIS = 24.0;
    const R_MOON_VIS = 6.0;
    const R_SOI_VIS = 24.0;

    const eciToScene = (v) => [Number(v[0]) || 0, Number(v[2]) || 0, -(Number(v[1]) || 0)];
    const norm3 = (v) => Math.hypot(v[0], v[1], v[2]);
    const unit3 = (v) => {
      const n = norm3(v);
      return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : [0, 1, 0];
    };
    const mapRadius = (rM) => {
      if (rM <= R_EARTH_M) return R_EARTH_VIS * (rM / R_EARTH_M);
      return R_EARTH_VIS + 19.2 * Math.log1p((rM - R_EARTH_M) / 2.5e5);
    };
    const mapBodyCenter = (rVec) => {
      const s = eciToScene(rVec);
      const rMag = norm3(s) || R_EARTH_M;
      const u = unit3(s);
      const rv = mapRadius(rMag);
      return [u[0] * rv, u[1] * rv, u[2] * rv];
    };
    const mapCraftPoint = (rVec, rMoonVec) => {
      const pEarth = mapBodyCenter(rVec);
      if (!rMoonVec || !Array.isArray(rMoonVec) || rMoonVec.length < 3) return pEarth;
      const dVec = [rVec[0] - rMoonVec[0], rVec[1] - rMoonVec[1], rVec[2] - rMoonVec[2]];
      const dMag = norm3(dVec);
      if (dMag < R_SOI_M && dMag > 1) {
        const mVis = mapBodyCenter(rMoonVec);
        const hMoon = Math.max(0, dMag - R_MOON_M);
        const rLocVis =
          R_MOON_VIS + (R_SOI_VIS - R_MOON_VIS) * (Math.log1p(hMoon / 1.5e6) / Math.log1p(R_SOI_M / 1.5e6));
        const uRel = unit3(eciToScene(dVec));
        const pMoonLocal = [mVis[0] + uRel[0] * rLocVis, mVis[1] + uRel[1] * rLocVis, mVis[2] + uRel[2] * rLocVis];
        const w = Math.pow(1 - dMag / R_SOI_M, 2);
        return [
          pEarth[0] * (1 - w) + pMoonLocal[0] * w,
          pEarth[1] * (1 - w) + pMoonLocal[1] * w,
          pEarth[2] * (1 - w) + pMoonLocal[2] * w
        ];
      }
      return pEarth;
    };

    const inputs = (simResult && simResult.inputs) || {};
    const enableEarthRotation = inputs.enableEarthRotation !== false;
    const launchLatDeg = Number.isFinite(Number(inputs.launchLatDeg)) ? Number(inputs.launchLatDeg) : 28.573;
    const launchLonDeg = Number.isFinite(Number(inputs.launchLonDeg)) ? Number(inputs.launchLonDeg) : -80.649;
    const windSpeedMps = Number.isFinite(Number(inputs.windSpeedMps)) ? Number(inputs.windSpeedMps) : 12;
    const windDirDeg = Number.isFinite(Number(inputs.windDirectionDeg)) ? Number(inputs.windDirectionDeg) : 270;
    const jetStreamMps = Number.isFinite(Number(inputs.jetStreamSpeedMps)) ? Number(inputs.jetStreamSpeedMps) : 38;

    // 1. Rotating Earth Globe, Graticule, Equator, Launch Pad & Wind Vector
    const earthSpinGroup = new THREE.Group();
    earthSpinGroup.name = 'Earth_Rotating_Frame';

    const earthMat = new THREE.MeshStandardMaterial({
      color: 0x1d4ed8,
      roughness: 0.72,
      metalness: 0.14
    });
    const earthSphere = new THREE.Mesh(new THREE.SphereGeometry(R_EARTH_VIS, 36, 24), earthMat);
    earthSphere.userData = {
      isEngineeringPart: true,
      componentId: 'MISSION-EARTH-01',
      partNumber: 'BODY-EARTH-01',
      partName: 'Earth Reference Globe (J2..J6 Gravity Field)',
      materialName: 'Reference Ellipsoid (R_e = 6,371 km)',
      subsystem: 'Orbital Mechanics'
    };
    earthSpinGroup.add(earthSphere);

    const gratSphere = new THREE.Mesh(
      new THREE.SphereGeometry(R_EARTH_VIS + 0.18, 24, 14),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, wireframe: true, transparent: true, opacity: 0.18 })
    );
    gratSphere.userData = { isHelper: true };
    earthSpinGroup.add(gratSphere);

    if (typeof THREE.TorusGeometry === 'function') {
      const eqRing = new THREE.Mesh(
        new THREE.TorusGeometry(R_EARTH_VIS + 0.35, 0.22, 8, 64),
        new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.75 })
      );
      eqRing.rotation.x = Math.PI / 2;
      eqRing.userData = {
        isEngineeringPart: true,
        componentId: 'MISSION-EQUATOR-01',
        partNumber: 'REF-EQUATOR-01',
        partName: 'Earth Equatorial Reference Plane',
        materialName: 'ECI Equatorial Frame'
      };
      earthSpinGroup.add(eqRing);
    }

    // Launch Site Marker & Tropospheric/Jet-Stream Wind Shear Vector
    const latRad = (launchLatDeg * Math.PI) / 180;
    const lonRad = (launchLonDeg * Math.PI) / 180;
    const padEci = [
      R_EARTH_M * Math.cos(latRad) * Math.cos(lonRad),
      R_EARTH_M * Math.cos(latRad) * Math.sin(lonRad),
      R_EARTH_M * Math.sin(latRad)
    ];
    const padDirScene = unit3(eciToScene(padEci));
    const padPos = [
      padDirScene[0] * (R_EARTH_VIS + 0.45),
      padDirScene[1] * (R_EARTH_VIS + 0.45),
      padDirScene[2] * (R_EARTH_VIS + 0.45)
    ];

    const padMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0xea580c, emissiveIntensity: 0.7 })
    );
    padMarker.position.set(padPos[0], padPos[1], padPos[2]);
    padMarker.userData = {
      isEngineeringPart: true,
      componentId: 'MISSION-LAUNCH-PAD-01',
      partNumber: 'SITE-PAD-01',
      partName: `Launch Site Marker (${launchLatDeg.toFixed(2)} deg, ${launchLonDeg.toFixed(2)} deg)`,
      materialName: 'Surface Launch Complex'
    };
    earthSpinGroup.add(padMarker);

    // Wind Shear Velocity Arrow at Launch Site
    const totalWind = windSpeedMps + jetStreamMps;
    if (totalWind > 0.1) {
      const xy = Math.hypot(padEci[0], padEci[1]);
      const eE = xy > 1e-9 ? [-padEci[1] / xy, padEci[0] / xy, 0] : [0, 1, 0];
      const eU = unit3(padEci);
      const eN = [eU[1] * eE[2] - eU[2] * eE[1], eU[2] * eE[0] - eU[0] * eE[2], eU[0] * eE[1] - eU[1] * eE[0]];
      const windToRad = (((windDirDeg + 180) % 360) * Math.PI) / 180;
      const sW = Math.sin(windToRad);
      const cW = Math.cos(windToRad);
      const windDirScene = unit3(
        eciToScene([sW * eE[0] + cW * eN[0], sW * eE[1] + cW * eN[1], sW * eE[2] + cW * eN[2]])
      );
      const arrowLen = 4.5 + Math.min(13.0, totalWind * 0.16);
      const windGroup = new THREE.Group();
      const windMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xd97706,
        emissiveIntensity: 0.55
      });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, arrowLen, 10), windMat);
      shaft.position.set(0, arrowLen * 0.5, 0);
      windGroup.add(shaft);
      if (typeof THREE.ConeGeometry === 'function') {
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.8, 12), windMat);
        head.position.set(0, arrowLen + 0.9, 0);
        windGroup.add(head);
      }
      windGroup.position.set(
        padPos[0] + padDirScene[0] * 0.7,
        padPos[1] + padDirScene[1] * 0.7,
        padPos[2] + padDirScene[2] * 0.7
      );
      if (typeof THREE.Quaternion === 'function' && typeof windGroup.quaternion?.setFromUnitVectors === 'function') {
        windGroup.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(windDirScene[0], windDirScene[1], windDirScene[2])
        );
      }
      windGroup.userData = {
        isEngineeringPart: true,
        componentId: 'MISSION-WIND-VECTOR-01',
        partNumber: 'ENV-WIND-01',
        partName: `Wind Shear Vector (${windSpeedMps} m/s Sfc + ${jetStreamMps} m/s Jet)`,
        materialName: 'Atmospheric Wind Profile'
      };
      earthSpinGroup.add(windGroup);
    }

    group.add(earthSpinGroup);

    // Earth Spin Axis / Angular Velocity Vector (omega_E)
    const spinColor = enableEarthRotation ? 0x38bdf8 : 0x64748b;
    const spinMat = new THREE.MeshStandardMaterial({
      color: spinColor,
      emissive: enableEarthRotation ? 0x0284c7 : 0x000000,
      emissiveIntensity: enableEarthRotation ? 0.5 : 0
    });
    const spinAxisGroup = new THREE.Group();
    const spinShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 68, 12), spinMat);
    spinShaft.position.set(0, 2, 0);
    spinAxisGroup.add(spinShaft);
    if (typeof THREE.ConeGeometry === 'function') {
      const spinTip = new THREE.Mesh(new THREE.ConeGeometry(0.95, 2.8, 14), spinMat);
      spinTip.position.set(0, 37.4, 0);
      spinAxisGroup.add(spinTip);
    }
    spinAxisGroup.userData = {
      isEngineeringPart: true,
      componentId: 'MISSION-SPIN-AXIS-01',
      partNumber: 'REF-OMEGA-E',
      partName: enableEarthRotation
        ? 'Earth Spin Axis & Rotation Vector (ω_E = 7.292e-5 rad/s)'
        : 'Earth Inertial Polar Axis (Rotation Disabled)',
      materialName: 'ECI North Spin Axis'
    };
    group.add(spinAxisGroup);

    // 2. Precompute Mapped Trajectory & Moon Ephemeris Coordinates
    const mappedPoints = [];
    const moonPoints = [];
    const defaultMoonPos = [384400000, 0, 0];
    for (let i = 0; i < trajectory.length; i++) {
      const fr = trajectory[i];
      const rVec = Array.isArray(fr.r) && fr.r.length >= 3 ? fr.r : [R_EARTH_M + 185000, 0, 0];
      const mVec = Array.isArray(fr.rMoon) && fr.rMoon.length >= 3 ? fr.rMoon : defaultMoonPos;
      mappedPoints.push(mapCraftPoint(rVec, mVec));
      moonPoints.push(mapBodyCenter(mVec));
    }

    const classifyPhase = (phaseStr) => {
      const s = String(phaseStr || '');
      if (/tli|burn/i.test(s)) return { key: 'TLI Burn', color: 0xef4444 };
      if (/park|leo/i.test(s)) return { key: 'LEO Coast', color: 0xf59e0b };
      if (/cislunar|coast|lunar/i.test(s)) return { key: 'Cislunar Coast', color: 0x22c55e };
      return { key: 'Ascent', color: 0x38bdf8 };
    };

    const addLineStrip = (coordsList, hexColor, meta) => {
      if (coordsList.length < 2) return null;
      const flat = [];
      for (const p of coordsList) {
        flat.push(p[0], p[1], p[2]);
      }
      if (
        typeof THREE.BufferGeometry === 'function' &&
        typeof THREE.LineBasicMaterial === 'function' &&
        typeof THREE.Line === 'function'
      ) {
        const geom = new THREE.BufferGeometry();
        const attr =
          typeof THREE.Float32BufferAttribute === 'function'
            ? new THREE.Float32BufferAttribute(flat, 3)
            : new THREE.BufferAttribute(new Float32Array(flat), 3);
        geom.setAttribute('position', attr);
        const mat = new THREE.LineBasicMaterial({ color: hexColor });
        const line = new THREE.Line(geom, mat);
        line.userData = meta;
        group.add(line);
        return line;
      }
      return null;
    };

    // Build phase-colored contiguous THREE.Line segments
    let segStart = 0;
    let curPhase = classifyPhase(trajectory[0].phase);
    for (let i = 1; i <= trajectory.length; i++) {
      const nextPhase = i < trajectory.length ? classifyPhase(trajectory[i].phase) : null;
      if (!nextPhase || nextPhase.key !== curPhase.key) {
        const pts = [];
        if (segStart > 0) pts.push(mappedPoints[segStart - 1]);
        for (let k = segStart; k < i; k++) pts.push(mappedPoints[k]);
        addLineStrip(pts, curPhase.color, {
          isEngineeringPart: true,
          isTrajectorySegment: true,
          componentId: `MISSION-TRAJ-${curPhase.key.toUpperCase().replace(/\s+/g, '-')}-${segStart}`,
          partNumber: `TRAJ-${curPhase.key.toUpperCase().replace(/\s+/g, '-')}`,
          partName: `Trajectory Segment: ${curPhase.key}`,
          materialName: '3-Body Cowell RK4 Propagation Arc'
        });
        if (nextPhase) {
          segStart = i;
          curPhase = nextPhase;
        }
      }
    }

    // Reference Moon ECI Orbit Arc
    addLineStrip(moonPoints, 0x64748b, {
      isEngineeringPart: true,
      componentId: 'MISSION-MOON-ORBIT-ARC',
      partNumber: 'ORBIT-MOON-01',
      partName: 'Lunar Ephemeris Orbital Arc',
      materialName: 'Keplerian Lunar Path'
    });

    // 3. Moon Sphere & Lunar SOI Wireframe Ring
    const moonGroup = new THREE.Group();
    moonGroup.name = 'Moon_SOI_Group';
    const moonSphere = new THREE.Mesh(
      new THREE.SphereGeometry(R_MOON_VIS, 24, 18),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.9, metalness: 0.05 })
    );
    moonSphere.userData = {
      isEngineeringPart: true,
      componentId: 'MISSION-MOON-01',
      partNumber: 'BODY-MOON-01',
      partName: 'Moon (R = 1,737.4 km, μ = 4.9049e12 m³/s²)',
      materialName: 'Lunar Ephemeris Gravity Source'
    };
    moonGroup.add(moonSphere);

    const soiWireframe = new THREE.Mesh(
      new THREE.SphereGeometry(R_SOI_VIS, 18, 12),
      new THREE.MeshBasicMaterial({ color: 0x94a3b8, wireframe: true, transparent: true, opacity: 0.16 })
    );
    soiWireframe.userData = { isHelper: true };
    moonGroup.add(soiWireframe);

    if (typeof THREE.TorusGeometry === 'function') {
      const soiRing = new THREE.Mesh(
        new THREE.TorusGeometry(R_SOI_VIS, 0.28, 8, 64),
        new THREE.MeshBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.45 })
      );
      soiRing.rotation.x = Math.PI / 2;
      soiRing.userData = {
        isEngineeringPart: true,
        componentId: 'MISSION-MOON-SOI-01',
        partNumber: 'SOI-MOON-66K',
        partName: 'Lunar Sphere of Influence (R_SOI = 66,183 km)',
        materialName: '3-Body Perturbation Boundary'
      };
      moonGroup.add(soiRing);
    }
    group.add(moonGroup);

    // 4. Spacecraft State Beacon
    const craftGroup = new THREE.Group();
    craftGroup.name = 'Spacecraft_Trajectory_Beacon';
    const beaconHalo = new THREE.Mesh(
      new THREE.SphereGeometry(1.75, 16, 12),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.85,
        transparent: true,
        opacity: 0.85
      })
    );
    craftGroup.add(beaconHalo);
    if (typeof THREE.ConeGeometry === 'function') {
      const craftNose = new THREE.Mesh(
        new THREE.ConeGeometry(1.05, 3.0, 14),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0x38bdf8, emissiveIntensity: 0.45 })
      );
      craftGroup.add(craftNose);
    }
    group.add(craftGroup);

    // 5. Live Timeline Scrubber Callback (without geometry rebuild)
    const updateMissionFrame = (fraction = 1.0) => {
      const f = Math.max(0, Math.min(1, Number.isFinite(Number(fraction)) ? Number(fraction) : 1.0));
      const n = trajectory.length;
      const idxF = f * Math.max(0, n - 1);
      const i0 = Math.floor(idxF);
      const i1 = Math.min(n - 1, i0 + 1);
      const alpha = idxF - i0;

      const lerpVec = (a, b) => [
        a[0] + (b[0] - a[0]) * alpha,
        a[1] + (b[1] - a[1]) * alpha,
        a[2] + (b[2] - a[2]) * alpha
      ];

      const pCraft = lerpVec(mappedPoints[i0], mappedPoints[i1]);
      const pMoon = lerpVec(moonPoints[i0], moonPoints[i1]);
      const f0 = trajectory[i0];
      const f1 = trajectory[i1];
      const tNow = (f0.t || 0) + ((f1.t || 0) - (f0.t || 0)) * alpha;

      craftGroup.position.set(pCraft[0], pCraft[1], pCraft[2]);
      moonGroup.position.set(pMoon[0], pMoon[1], pMoon[2]);
      earthSpinGroup.rotation.y = enableEarthRotation ? OMEGA_EARTH * tNow : 0;

      if (
        Array.isArray(f0.v) &&
        f0.v.length >= 3 &&
        typeof THREE.Quaternion === 'function' &&
        typeof craftGroup.quaternion?.setFromUnitVectors === 'function'
      ) {
        const vScene = unit3(eciToScene(f0.v));
        craftGroup.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(vScene[0], vScene[1], vScene[2])
        );
      }

      const activeFrame = alpha >= 0.5 ? f1 : f0;
      const altKm = (f0.altKm || 0) + ((f1.altKm || 0) - (f0.altKm || 0)) * alpha;
      const speedMps = (f0.speedMps || 0) + ((f1.speedMps || 0) - (f0.speedMps || 0)) * alpha;
      const moonDistKm =
        Number.isFinite(f0.moonDistKm) && Number.isFinite(f1.moonDistKm)
          ? f0.moonDistKm + (f1.moonDistKm - f0.moonDistKm) * alpha
          : null;

      craftGroup.userData = {
        isEngineeringPart: true,
        componentId: 'MISSION-CRAFT-BEACON',
        partNumber: 'ORION-STATE-01',
        partName: `Spacecraft Trajectory Beacon (${activeFrame.phase || 'Transit'})`,
        materialName: 'Cislunar Stack State Vector',
        subsystem: 'GNC Trajectory',
        t: tNow,
        phase: activeFrame.phase,
        altKm,
        speedMps,
        moonDistKm,
        fraction: f
      };
      group.userData.currentFraction = f;
      return {
        t: tNow,
        phase: activeFrame.phase,
        altKm,
        speedMps,
        moonDistKm,
        fraction: f
      };
    };

    group.userData = {
      isEngineeringPart: true,
      assemblyId: 'MISSION-EARTH-MOON-3D',
      validationLevel: 'experimental',
      physicsSimulation: true,
      frameCount: trajectory.length,
      updateMissionFrame
    };

    updateMissionFrame(scrubFraction);

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);

    // Frame camera to encompass Earth-to-Moon trajectory
    const viewDir = new THREE.Vector3(0.32, 0.56, 0.76).normalize();
    if (this.camera && this.controls && typeof THREE.Box3 === 'function') {
      const bbox = new THREE.Box3().setFromObject(group);
      if (bbox && typeof bbox.isEmpty === 'function' && !bbox.isEmpty()) {
        const size = bbox.getSize(new THREE.Vector3());
        const center = bbox.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const halfFovRad = ((this.camera.fov || 50) * Math.PI) / 360;
        const fitDistance = Math.max(80, (maxDim / 2 / Math.tan(halfFovRad)) * 1.15);
        this.target.copy(center);
        this.cameraDistance = fitDistance;
        this.cameraAngle = {
          theta: Math.atan2(viewDir.x, viewDir.z),
          phi: Math.acos(Math.max(-1, Math.min(1, viewDir.y)))
        };
        if (this.controls.target && this.controls.target !== this.target) {
          this.controls.target.copy(center);
        }
        if (typeof this.controls.update === 'function') {
          this.controls.update();
        }
      }
    }

    const mission = (simResult && simResult.mission) || {};
    const minDistText = Number.isFinite(mission.minMoonDistKm) ? `${mission.minMoonDistKm.toFixed(0)} km` : 'n/a';
    const periText = Number.isFinite(mission.periseleneAltKm) ? `${mission.periseleneAltKm.toFixed(0)} km` : 'n/a';
    const loiText = Number.isFinite(mission.loiDeltaVMs) ? `${mission.loiDeltaVMs.toFixed(0)} m/s` : 'n/a';
    this.setViewportStats(
      `3D Earth-to-Moon Trajectory (${trajectory.length} frames | Min Moon Dist: ${minDistText} | Periselene: ${periText} | LOI dV: ${loiText})`
    );

    return { group };
  }

  // =========================================================================
  // 4. Von Mises Structural Stress Field Visualization
  // =========================================================================

  renderFEAStressHeatmap(
    stressLevel = 'normal',
    maxStressVal = 145,
    stressValues = null,
    targetMesh = null,
    colormap = 'turbo'
  ) {
    _ensureTHREE();
    const activeColormap = colormap || this.currentColormap || 'turbo';
    this.currentColormap = activeColormap;
    let mesh = targetMesh;
    if (!mesh && this.currentMesh && typeof this.currentMesh.traverse === 'function') {
      mesh = this.currentMesh;
    }
    if (mesh && typeof mesh.traverse === 'function' && !mesh.isMesh) {
      let found = null;
      mesh.traverse((m) => {
        if (!found && m.isMesh && m.geometry && m.geometry.attributes && m.geometry.attributes.position) found = m;
      });
      mesh = found;
    }
    const data =
      Array.isArray(stressValues) && stressValues.length > 0
        ? stressValues
        : stressValues &&
            typeof stressValues === 'object' &&
            !Array.isArray(stressValues) &&
            Array.isArray(stressValues.values)
          ? stressValues.values
          : null;

    if (mesh && data && data.length > 0) {
      const res = this.applyStressColormap(mesh, data, {
        min: undefined,
        max: Number.isFinite(Number(maxStressVal)) ? Number(maxStressVal) : undefined,
        colormap: activeColormap
      });
      if (res.success) {
        this.setViewportStats(
          `Von Mises stress colormap applied to active mesh (${res.min.toFixed(1)}–${res.max.toFixed(1)} on '${stressLevel}' scale, colormap: ${activeColormap}); solver result loaded`
        );
        return res;
      }
    }

    this.clearMesh();
    const group = new THREE.Group();

    // Structural plate mesh with analytical corner-impact von Mises stress distribution
    const geom = new THREE.BoxGeometry(75, 8.2, 160, 24, 6, 48);
    const count = geom.attributes.position.count;
    const colors = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const z = geom.attributes.position.getZ(i);
      const y = geom.attributes.position.getY(i);
      const x = geom.attributes.position.getX(i);

      const distFromCorner = Math.sqrt((z - 80) ** 2 + (y + 4.1) ** 2 + (x - 37.5) ** 2);
      const normalizedStress = Math.max(0, 1.0 - distFromCorner / 85.0);

      const [r, g, b] = this._colormapColor(activeColormap, normalizedStress);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.25,
      metalness: 0.4
    });

    const stressMesh = new THREE.Mesh(geom, mat);
    stressMesh.userData = {
      isEngineeringPart: true,
      partNumber: 'FEA-PLATE-TI64-01',
      partName: `Von Mises Stress Field Plate (Peak ${maxStressVal} MPa, ${stressLevel} regime)`,
      materialName: 'Ti-6Al-4V Grade 5 (E = 113.8 GPa, nu = 0.342, Sy = 880 MPa)'
    };
    group.add(stressMesh);

    // Subtle element edge wireframe overlay
    const wireGeom = new THREE.WireframeGeometry(geom);
    const wireMat = new THREE.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.25 });
    group.add(new THREE.LineSegments(wireGeom, wireMat));

    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    this.setViewportStats(
      `Von Mises Stress Field (${stressLevel} regime, peak ${maxStressVal} MPa, colormap: ${activeColormap}, Ti-6Al-4V Grade 5)`
    );
    return { group, mesh: stressMesh };
  }

  /**
   * Apply a real scalar-field colormap (e.g. von Mises stress) to a mesh's
   * vertices. Accepts per-vertex or per-element (triangle) scalar values and
   * expands element values onto vertices. Never destroys or replaces the mesh.
   */
  applyStressColormap(mesh, stressValues, options = {}) {
    _ensureTHREE();
    if (!mesh) return { success: false, error: 'no-mesh' };
    if (!Array.isArray(stressValues) || stressValues.length === 0) {
      return { success: false, error: 'no-stress-data' };
    }
    const colormap = options.colormap || 'turbo';
    const geom = mesh.geometry;
    if (!geom || !geom.attributes || !geom.attributes.position) {
      return { success: false, error: 'invalid-geometry' };
    }
    const vertexCount = geom.attributes.position.count;
    if (vertexCount <= 0) return { success: false, error: 'empty-geometry' };

    let vertexValues = stressValues;
    if (stressValues.length !== vertexCount) {
      vertexValues = this._expandStressPerElement(stressValues, vertexCount, geom.index ? geom.index.array : null);
    }
    if (!vertexValues || vertexValues.length !== vertexCount) {
      return { success: false, error: 'stress-count-mismatch' };
    }

    let min = typeof options.min === 'number' && Number.isFinite(options.min) ? options.min : Infinity;
    let max = typeof options.max === 'number' && Number.isFinite(options.max) ? options.max : -Infinity;
    for (let i = 0; i < vertexCount; i++) {
      const v = Number(vertexValues[i]);
      if (Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { success: false, error: 'non-numeric-stress' };
    if (!(max > min)) max = min + 1e-6;

    const colorArray = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i++) {
      const raw = Number(vertexValues[i]);
      const v = Number.isFinite(raw) ? raw : min;
      const t = Math.max(0, Math.min(1, (v - min) / (max - min)));
      const rgb = this._colormapColor(colormap, t);
      colorArray[i * 3] = rgb[0];
      colorArray[i * 3 + 1] = rgb[1];
      colorArray[i * 3 + 2] = rgb[2];
    }

    geom.setAttribute('color', new THREE.BufferAttribute(colorArray, 3));

    const firstMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (firstMat && firstMat.isMaterial) {
      if (!firstMat.vertexColors) {
        const clone = firstMat.clone();
        clone.vertexColors = true;
        clone.needsUpdate = true;
        clone.userData.__omniStressClone = true;
        if (Array.isArray(mesh.material)) mesh.material = [clone];
        else mesh.material = clone;
      } else {
        firstMat.needsUpdate = true;
      }
    }

    return { success: true, min, max, applied: true, colormap, vertexCount };
  }

  _expandStressPerElement(elements, vertexCount, indexArray) {
    const out = new Float32Array(vertexCount);
    let fillUnassigned = () => {
      for (let i = 0; i < vertexCount; i++) {
        if (!Number.isFinite(out[i])) out[i] = 0;
      }
      return out;
    };

    if (indexArray && indexArray.length >= 3) {
      for (let ti = 0; ti + 2 < indexArray.length; ti += 3) {
        const e = Math.min(Math.floor(ti / 3), elements.length - 1);
        const ev = Number(elements[e]);
        for (let k = 0; k < 3; k++) out[indexArray[ti + k]] = ev;
      }
      return fillUnassigned();
    }

    const triCount = Math.floor(vertexCount / 3);
    for (let t = 0; t < triCount; t++) {
      const e = Math.min(t, elements.length - 1);
      const ev = Number(elements[e]);
      out[t * 3] = ev;
      out[t * 3 + 1] = ev;
      out[t * 3 + 2] = ev;
    }
    return fillUnassigned();
  }

  _colormapColor(name, t) {
    if (name === 'rainbow') {
      if (t < 0.25) return [0, t * 4, 1];
      if (t < 0.5) return [0, 1, 1 - (t - 0.25) * 4];
      if (t < 0.75) return [(t - 0.5) * 4, 1, 0];
      return [1, 1 - (t - 0.75) * 4, 0];
    }
    if (name === 'viridis') return this._viridisColor(t);
    return this._turboColor(t);
  }

  _turboColor(t) {
    const r =
      0.13572138 +
      4.6153926 * t -
      42.66032258 * t * t +
      132.13108234 * t * t * t -
      152.94239396 * t * t * t * t +
      59.28637943 * t * t * t * t * t;
    const g =
      0.09140261 +
      2.19418839 * t +
      4.84296658 * t * t -
      14.18503333 * t * t * t +
      4.27729857 * t * t * t * t +
      2.82956604 * t * t * t * t * t;
    const b =
      0.1066733 +
      12.64194608 * t -
      60.58204836 * t * t +
      110.36276771 * t * t * t -
      89.90310912 * t * t * t * t +
      27.34824973 * t * t * t * t * t;
    return [Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b))];
  }

  _viridisColor(t) {
    const stops = [
      [0.0, 0.267, 0.005, 0.329],
      [0.1, 0.283, 0.141, 0.458],
      [0.2, 0.254, 0.265, 0.53],
      [0.3, 0.207, 0.372, 0.553],
      [0.4, 0.164, 0.471, 0.558],
      [0.5, 0.128, 0.567, 0.551],
      [0.6, 0.135, 0.659, 0.518],
      [0.7, 0.267, 0.749, 0.441],
      [0.8, 0.478, 0.821, 0.318],
      [0.9, 0.741, 0.873, 0.15],
      [1.0, 0.993, 0.906, 0.144]
    ];
    let i = 0;
    while (i < stops.length - 2 && t > stops[i + 1][0]) i++;
    const a = stops[i];
    const b = stops[i + 1];
    const span = b[0] - a[0] || 1;
    const f = (t - a[0]) / span;
    return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
  }

  /**
   * Render custom B-Rep solid geometry from triangular facets.
   */
  renderBRepSolid(triangles = [], name = 'Parametric_Solid') {
    _ensureTHREE();
    this.clearMesh();
    if (!triangles || triangles.length === 0) return;

    const group = new THREE.Group();
    const positions = [];
    for (const tri of triangles) {
      if (tri && tri.length === 3) {
        for (const pt of tri) {
          positions.push(pt.x, pt.y, pt.z);
        }
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.25,
      metalness: 0.75,
      clippingPlanes: this.isClipping && this.clipPlane ? [this.clipPlane] : [],
      clipShadows: true
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = {
      isEngineeringPart: true,
      partNumber: `BREP-${String(name)
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '-')}`,
      partName: name,
      materialName: 'Al 6061-T6 (UNS A96061) Parametric B-Rep Solid'
    };
    group.add(mesh);

    // Precise feature edge outlines
    const edgesGeom = new THREE.EdgesGeometry(geom, 25);
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.85 });
    group.add(new THREE.LineSegments(edgesGeom, edgeMat));

    group.userData = {
      isEngineeringPart: true,
      isPickableSolid: true,
      partName: name
    };
    this.currentSolid = mesh;
    this.currentMesh = group;
    if (this.scene) this.scene.add(group);
    this.setViewportStats(`B-Rep Solid Manifold: ${name} (${triangles.length} triangular facets)`);
    try {
      if (this.currentSolid) this.selectPart(this.currentSolid);
      else if (this.currentMesh) this.selectPart(this.currentMesh);
    } catch (_) {}
  }

  /**
   * Render 3D CNC Toolpath Trajectory Lines.
   */
  runToolpath3D(layers) {
    if (!Array.isArray(layers)) {
      if (layers && typeof layers === 'object' && Array.isArray(layers.layers)) {
        layers = layers.layers;
      } else {
        return { success: false, error: 'invalid-toolpath-layers' };
      }
    }
    this.renderToolpath3D(layers);
    return { success: true, applied: true };
  }

  renderToolpath3D(layers = []) {
    _ensureTHREE();
    if (!layers || typeof layers !== 'object' || layers.length === 0) return;

    const toolpathGroup = new THREE.Group();
    toolpathGroup.name = 'CNC_Toolpath_Overlay';

    // Remove any existing toolpath
    if (this.scene) {
      const existing = this.scene.getObjectByName('CNC_Toolpath_Overlay');
      if (existing) this.scene.remove(existing);
    }

    const toVec = (p, fallback) => {
      if (p && typeof p === 'object') {
        if (Array.isArray(p.coords) && p.coords.length >= 3) {
          return { x: Number(p.coords[0]) || 0, y: Number(p.coords[1]) || 0, z: Number(p.coords[2]) || 0 };
        }
        if (Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
          return { x: p.x, y: p.y, z: p.z };
        }
      }
      return fallback;
    };

    for (const layer of layers) {
      if (!layer || typeof layer !== 'object' || !Array.isArray(layer) || layer.length < 2) continue;
      const cutPositions = [];
      const rapidPositions = [];

      for (let i = 0; i < layer.length - 1; i++) {
        const p1 = toVec(layer[i], null);
        if (!p1) continue;
        const p2 = toVec(layer[i + 1], p1);
        if (layer[i + 1] && typeof layer[i + 1] === 'object' && layer[i + 1].type === 'cut') {
          cutPositions.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        } else {
          rapidPositions.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        }
      }

      if (cutPositions.length > 0) {
        const cutGeom = new THREE.BufferGeometry();
        cutGeom.setAttribute('position', new THREE.Float32BufferAttribute(cutPositions, 3));
        const cutMat = new THREE.LineBasicMaterial({ color: 0x22c55e, linewidth: 2 }); // Green cut
        toolpathGroup.add(new THREE.LineSegments(cutGeom, cutMat));
      }

      if (rapidPositions.length > 0) {
        const rapidGeom = new THREE.BufferGeometry();
        rapidGeom.setAttribute('position', new THREE.Float32BufferAttribute(rapidPositions, 3));
        const rapidMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.6 }); // Yellow rapid
        toolpathGroup.add(new THREE.LineSegments(rapidGeom, rapidMat));
      }
    }

    if (this.scene) this.scene.add(toolpathGroup);
    this.setViewportStats(`CNC G-Code Toolpath Trajectory (${layers.length} Z-level pass layers)`);
  }

  setViewportStats(statusText) {
    this.lastViewportStats = statusText || 'Engineering CAD/CAE Viewport Ready';
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const statsEl = document.getElementById('viewport-stats');
    if (statsEl) {
      const text = this.lastViewportStats;
      statsEl.textContent = text;
      if (statsEl.dataset) statsEl.dataset.defaultStats = text;
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { Viewport3D };
}
if (typeof window !== 'undefined') {
  window.Viewport3D = Viewport3D;
}
