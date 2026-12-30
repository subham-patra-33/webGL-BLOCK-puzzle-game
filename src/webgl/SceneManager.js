import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { BLOCK_PALETTE, BOARD_SIZE } from '../constants.js';

const MAX_PARTICLES = 160;
const BLOCK_HEIGHT = 0.78;
const BLOCK_Y = 0.40;
const DRAG_Y = 1.32;

function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

export class SceneManager {
  constructor({ mountEl, stageEl, onContextLost, onContextRestored }) {
    this.mountEl = mountEl || document.body;
    this.stageEl = stageEl;
    this.onContextLost = onContextLost;
    this.onContextRestored = onContextRestored;

    this.ready = false;
    this.paused = false;
    this.minimized = false;
    this.rafId = 0;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.pmremGenerator = null;
    this.envRT = null;

    this.boardGroup = null;
    this.blocksGroup = null;
    this.previewGroup = null;
    this.floatingGroup = null;

    this.blockMeshes = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));
    this.previewPool = [];
    this.placingAnims = [];
    this.clearingAnims = [];
    this._tempColor = new THREE.Color();
    this._resizeDirty = false;

    this.raycaster = new THREE.Raycaster();
    this.boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -DRAG_Y);
    this.ndc = new THREE.Vector2();
    this.hitPoint = new THREE.Vector3();

    // Natural tele-lens elevated angle — eliminates excessive trapezoid distortion while showing 3D side faces
    this.baseCamDir = new THREE.Vector3(0, 0.92, 0.39).normalize();
    this.camDist = 28;
    this.parallaxTarget = new THREE.Vector2(0, 0);
    this.parallaxCurrent = new THREE.Vector2(0, 0);
    this.shakeIntensity = 0;
    this.boardImpulse = 0;

    this.dragTargetPos = new THREE.Vector3();
    this.dragCurrentPos = new THREE.Vector3();
    this.dragActive = false;
    this.elapsedTime = 0;

    this.geometries = [];
    this.materials = [];
    this.textures = [];
    this.thumbnailCache = new Map();
    this.thumbScene = null;
    this.thumbCamera = null;
    this.thumbGroup = null;
    this.thumbCanvas = null;
    this.thumbCtx = null;

    this._onVisibilityChange = this._handleVisibilityChange.bind(this);
    this._onContextLost = this._handleContextLost.bind(this);
    this._onContextRestored = this._handleContextRestored.bind(this);
    this._animate = this._loop.bind(this);
  }

  _getOptimalPixelRatio() {
    const dpr = window.devicePixelRatio || 1;
    const isSmall = window.innerWidth <= 768;
    const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4;
    const cap = isSmall || lowMem ? 1.5 : 2;
    return Math.min(dpr, cap);
  }

  init(onProgress) {
    const report = typeof onProgress === 'function' ? onProgress : () => {};
    report(15, 'CHECKING WEBGL CAPABILITIES');
    if (!this._isWebGLAvailable()) {
      return false;
    }

    try {
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(22, window.innerWidth / window.innerHeight, 0.1, 160);

      const isSmall = window.innerWidth <= 768;
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: isSmall ? 'default' : 'high-performance',
      });
      this.renderer.setPixelRatio(this._getOptimalPixelRatio());
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      // Only re-render shadow map when blocks/pieces actually change
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.24;

      const canvas = this.renderer.domElement;
      canvas.className = 'webgl-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.addEventListener('webglcontextlost', this._onContextLost, false);
      canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);
      this.mountEl.prepend(canvas);

      report(35, 'GENERATING LIGHTING ENVIRONMENT');
      // Studio environment for soft glossy bevel reflections
      this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRT = this.pmremGenerator.fromScene(roomEnv, 0.04);
      this.scene.environment = this.envRT.texture;
      roomEnv.dispose();
      // PMREM generator is no longer needed once envRT is generated
      this.pmremGenerator.dispose();
      this.pmremGenerator = null;

      this._setupLights();

      report(55, 'BUILDING 3D BOARD GEOMETRY');
      this._createSharedResources();
      this._buildBoard();

      report(75, 'INITIALIZING PARTICLE POOLS');
      this._buildAmbientParticles();
      this._buildBurstParticles();
      this._setupThumbnailRenderer();

      document.addEventListener('visibilitychange', this._onVisibilityChange);

      this.ready = true;
      this.resize();
      report(92, 'STARTING RENDER ENGINE');
      this._startLoop();
      return true;
    } catch (err) {
      console.warn('WebGL initialization failed, falling back to 2D board.', err);
      this.dispose();
      return false;
    }
  }

  _isWebGLAvailable() {
    try {
      const canvas = document.createElement('canvas');
      return !!(
        window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'))
      );
    } catch {
      return false;
    }
  }

  _setupLights() {
    // Rich ambient hemisphere light to lift shadow areas cleanly
    const hemi = new THREE.HemisphereLight(0xf5f8ff, 0x384e75, 1.45);
    this.scene.add(hemi);

    // Warm primary key light from top-left-front
    const key = new THREE.DirectionalLight(0xfffaf0, 2.45);
    key.position.set(-5.8, 15, 9.5);
    key.castShadow = true;
    const shadowSize = window.innerWidth <= 768 ? 512 : 1024;
    key.shadow.mapSize.set(shadowSize, shadowSize);
    key.shadow.camera.near = 3;
    key.shadow.camera.far = 36;
    const d = 7.4;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 3.5;
    this.scene.add(key);

    // Cool fill light illuminating right and front side faces
    const fill = new THREE.DirectionalLight(0xbadcff, 1.2);
    fill.position.set(8.5, 6.5, 7.5);
    this.scene.add(fill);

    // Subtle back-rim for crisp bevel separation
    const rim = new THREE.DirectionalLight(0xd4d0ff, 0.85);
    rim.position.set(1.5, 6.5, -9.5);
    this.scene.add(rim);
  }

  _createSharedResources() {
    // Solid bevelled 3D cubes with clearly visible side faces
    this.blockGeo = new RoundedBoxGeometry(0.88, BLOCK_HEIGHT, 0.88, 4, 0.115);
    // Distinct raised bevelled grid cell tiles + subtle recessed inner socket cap
    this.socketGeo = new RoundedBoxGeometry(0.90, 0.16, 0.90, 3, 0.065);
    this.socketCapGeo = new RoundedBoxGeometry(0.68, 0.025, 0.68, 2, 0.04);
    this.shardGeo = new RoundedBoxGeometry(0.24, 0.24, 0.24, 2, 0.04);
    this.geometries.push(this.blockGeo, this.socketGeo, this.socketCapGeo, this.shardGeo);

    // Glossy satin clearcoat physical materials for rich tactile 3D cubes
    this.blockMaterials = BLOCK_PALETTE.map((c) => {
      const mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(c.hex),
        emissive: new THREE.Color(c.emissive),
        emissiveIntensity: 0.16,
        roughness: 0.2,
        metalness: 0.06,
        clearcoat: 0.65,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.3,
      });
      this.materials.push(mat);
      return mat;
    });

    this.previewValidMat = new THREE.MeshPhysicalMaterial({
      color: 0x4ef5d6,
      emissive: 0x1cb89f,
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.05,
      transparent: true,
      opacity: 0.68,
    });

    this.previewInvalidMat = new THREE.MeshPhysicalMaterial({
      color: 0xff5e78,
      emissive: 0xb81a38,
      emissiveIntensity: 0.62,
      roughness: 0.25,
      metalness: 0.05,
      transparent: true,
      opacity: 0.64,
    });

    this.lineHighlightMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      emissive: 0x7ef7ff,
      emissiveIntensity: 0.9,
      roughness: 0.12,
      metalness: 0.12,
      clearcoat: 0.8,
    });

    this.materials.push(this.previewValidMat, this.previewInvalidMat, this.lineHighlightMat);
  }

  _buildBoard() {
    this.boardGroup = new THREE.Group();
    this.scene.add(this.boardGroup);

    // Deep stepped architectural plinth base
    const frameGeo = new RoundedBoxGeometry(11.35, 0.84, 11.35, 5, 0.28);
    const frameMat = new THREE.MeshPhysicalMaterial({
      color: 0x334970,
      roughness: 0.32,
      metalness: 0.34,
      clearcoat: 0.35,
      clearcoatRoughness: 0.28,
      envMapIntensity: 1.2,
    });
    this.geometries.push(frameGeo);
    this.materials.push(frameMat);

    const frame = new THREE.Mesh(frameGeo, frameMat);
    frame.position.y = -0.45;
    frame.receiveShadow = true;
    frame.castShadow = true;
    this.boardGroup.add(frame);

    // Raised sculpted collar rails framing the 10x10 playing tray
    const railMat = new THREE.MeshPhysicalMaterial({
      color: 0x4b6899,
      roughness: 0.28,
      metalness: 0.38,
      clearcoat: 0.4,
      clearcoatRoughness: 0.24,
      envMapIntensity: 1.25,
    });
    this.materials.push(railMat);

    const hRailGeo = new RoundedBoxGeometry(10.82, 0.24, 0.32, 3, 0.08);
    const vRailGeo = new RoundedBoxGeometry(0.32, 0.24, 10.22, 3, 0.08);
    this.geometries.push(hRailGeo, vRailGeo);

    const topRail = new THREE.Mesh(hRailGeo, railMat);
    topRail.position.set(0, 0.05, -5.25);
    const botRail = new THREE.Mesh(hRailGeo, railMat);
    botRail.position.set(0, 0.05, 5.25);
    const leftRail = new THREE.Mesh(vRailGeo, railMat);
    leftRail.position.set(-5.25, 0.05, 0);
    const rightRail = new THREE.Mesh(vRailGeo, railMat);
    rightRail.position.set(5.25, 0.05, 0);
    [topRail, botRail, leftRail, rightRail].forEach((r) => {
      r.castShadow = true;
      r.receiveShadow = true;
      this.boardGroup.add(r);
    });

    // Recessed mid-slate bed for crisp cell separation
    const bedGeo = new RoundedBoxGeometry(10.24, 0.14, 10.24, 2, 0.06);
    const bedMat = new THREE.MeshStandardMaterial({
      color: 0x1e2d4a,
      roughness: 0.52,
      metalness: 0.18,
    });
    this.geometries.push(bedGeo);
    this.materials.push(bedMat);

    const bed = new THREE.Mesh(bedGeo, bedMat);
    bed.position.y = -0.06;
    bed.receiveShadow = true;
    this.boardGroup.add(bed);

    // 100 bright, clearly distinguishable bevelled 3D cell tiles in one draw call
    const socketMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.30,
      metalness: 0.14,
      clearcoat: 0.25,
      clearcoatRoughness: 0.32,
      envMapIntensity: 1.0,
    });
    this.materials.push(socketMat);

    const capMat = new THREE.MeshStandardMaterial({
      color: 0x30456b,
      roughness: 0.45,
      metalness: 0.12,
    });
    this.materials.push(capMat);

    const sockets = new THREE.InstancedMesh(this.socketGeo, socketMat, BOARD_SIZE * BOARD_SIZE);
    sockets.receiveShadow = true;
    const socketCaps = new THREE.InstancedMesh(this.socketCapGeo, capMat, BOARD_SIZE * BOARD_SIZE);
    socketCaps.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const cellLight = new THREE.Color(0x476190);
    const cellDark = new THREE.Color(0x3b527c);

    let idx = 0;
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        dummy.position.set(x - 4.5, -0.05, y - 4.5);
        dummy.updateMatrix();
        sockets.setMatrixAt(idx, dummy.matrix);
        sockets.setColorAt(idx, (x + y) % 2 === 0 ? cellLight : cellDark);

        dummy.position.set(x - 4.5, 0.032, y - 4.5);
        dummy.updateMatrix();
        socketCaps.setMatrixAt(idx, dummy.matrix);
        idx++;
      }
    }
    sockets.instanceMatrix.needsUpdate = true;
    if (sockets.instanceColor) sockets.instanceColor.needsUpdate = true;
    socketCaps.instanceMatrix.needsUpdate = true;
    this.boardGroup.add(sockets, socketCaps);

    // Subtle soft ambient pedestal shadow/tint plane beneath the board (128x128 saves 4x VRAM)
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 128;
    glowCanvas.height = 128;
    const gctx = glowCanvas.getContext('2d');
    const grad = gctx.createRadialGradient(64, 64, 15, 64, 64, 64);
    grad.addColorStop(0, 'rgba(65, 165, 210, 0.22)');
    grad.addColorStop(0.55, 'rgba(95, 118, 220, 0.09)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, 128, 128);

    const glowTex = new THREE.CanvasTexture(glowCanvas);
    glowTex.generateMipmaps = false;
    glowTex.minFilter = THREE.LinearFilter;
    glowTex.magFilter = THREE.LinearFilter;
    this.textures.push(glowTex);
    const glowGeo = new THREE.PlaneGeometry(16, 16);
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      depthWrite: false,
    });
    this.geometries.push(glowGeo);
    this.materials.push(glowMat);

    const glowPlane = new THREE.Mesh(glowGeo, glowMat);
    glowPlane.rotation.x = -Math.PI / 2;
    glowPlane.position.y = -0.92;
    this.boardGroup.add(glowPlane);

    this.blocksGroup = new THREE.Group();
    this.previewGroup = new THREE.Group();
    this.floatingGroup = new THREE.Group();
    this.boardGroup.add(this.blocksGroup, this.previewGroup, this.floatingGroup);
  }

  _buildAmbientParticles() {
    const count = 80;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 32;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 16;
      positions[i * 3 + 2] = -5 - Math.random() * 14;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x8deff5,
      size: 0.09,
      transparent: true,
      opacity: 0.42,
      sizeAttenuation: true,
    });
    this.geometries.push(geo);
    this.materials.push(mat);

    this.ambientPoints = new THREE.Points(geo, mat);
    this.scene.add(this.ambientPoints);
  }

  _buildBurstParticles() {
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.18,
      metalness: 0.12,
      clearcoat: 0.5,
      emissive: 0x22324d,
      emissiveIntensity: 0.25,
    });
    this.materials.push(mat);

    this.burstMesh = new THREE.InstancedMesh(this.shardGeo, mat, MAX_PARTICLES);
    this.burstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.burstMesh.frustumCulled = false;

    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color(0xffffff);
    this.particles = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.burstMesh.setMatrixAt(i, zero);
      this.burstMesh.setColorAt(i, white);
      this.particles.push({
        active: false,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0,
        vrx: 0, vry: 0,
        life: 0, maxLife: 0.6,
      });
    }
    this.burstMesh.instanceMatrix.needsUpdate = true;
    if (this.burstMesh.instanceColor) this.burstMesh.instanceColor.needsUpdate = true;
    this.boardGroup.add(this.burstMesh);
    this._dummy = new THREE.Object3D();
  }

  _setupThumbnailRenderer() {
    this.thumbScene = new THREE.Scene();
    this.thumbScene.environment = this.envRT.texture;
    const hemi = new THREE.HemisphereLight(0xf5f8ff, 0x32456b, 1.5);
    const key = new THREE.DirectionalLight(0xfffaf2, 2.5);
    key.position.set(-4, 9, 7);
    const fill = new THREE.DirectionalLight(0x9be0ff, 1.2);
    fill.position.set(6, 4, 5);
    this.thumbScene.add(hemi, key, fill);

    this.thumbGroup = new THREE.Group();
    this.thumbScene.add(this.thumbGroup);

    this.thumbCamera = new THREE.PerspectiveCamera(22, 1.35, 0.1, 50);
    this.thumbCanvas = document.createElement('canvas');
    this.thumbCanvas.width = 216;
    this.thumbCanvas.height = 160;
    this.thumbCtx = this.thumbCanvas.getContext('2d');
  }

  /**
   * Renders a crisp 3D snapshot of a tray piece using the exact same block geometry,
   * bevels, clearcoat materials, and studio lighting as the main board.
   */
  renderPieceThumbnail(shape, colorIndex) {
    if (!this.ready || !this.thumbScene) return null;
    const cacheKey = `${colorIndex}:${shape.map((p) => p.join(',')).join('|')}`;
    if (this.thumbnailCache.has(cacheKey)) {
      return this.thumbnailCache.get(cacheKey);
    }

    while (this.thumbGroup.children.length > 0) {
      this.thumbGroup.remove(this.thumbGroup.children[0]);
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [dx, dy] of shape) {
      if (dx < minX) minX = dx;
      if (dx > maxX) maxX = dx;
      if (dy < minY) minY = dy;
      if (dy > maxY) maxY = dy;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const spanX = maxX - minX + 1;
    const spanY = maxY - minY + 1;
    const maxSpan = Math.max(spanX, spanY, 2.2);

    const mat = this.blockMaterials[colorIndex % this.blockMaterials.length];
    for (const [dx, dy] of shape) {
      const mesh = new THREE.Mesh(this.blockGeo, mat);
      mesh.position.set(dx - cx, 0, dy - cy);
      this.thumbGroup.add(mesh);
    }

    // Match the board's exact tele-lens elevated 3D angle
    const dist = maxSpan * 3.1 + 1.8;
    this.thumbCamera.position.set(0, dist * 0.92, dist * 0.39);
    this.thumbCamera.lookAt(0, -0.05, 0);

    const prevW = this.renderer.domElement.width;
    const prevH = this.renderer.domElement.height;
    const prevPR = this.renderer.getPixelRatio();
    const tw = this.thumbCanvas.width;
    const th = this.thumbCanvas.height;

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(tw, th, false);
    this.renderer.clear();
    this.renderer.render(this.thumbScene, this.thumbCamera);

    this.thumbCtx.clearRect(0, 0, tw, th);
    this.thumbCtx.drawImage(this.renderer.domElement, 0, 0, tw, th);

    // Restore main viewport size immediately
    this.renderer.setPixelRatio(prevPR);
    this.renderer.setSize(prevW / prevPR, prevH / prevPR, false);
    this.renderer.render(this.scene, this.camera);

    const url = this.thumbCanvas.toDataURL('image/png');
    this.thumbnailCache.set(cacheKey, url);
    return url;
  }

  resize() {
    if (!this.ready || !this.stageEl || this.minimized) return;
    const mountRect = this.mountEl.getBoundingClientRect();
    const w = Math.round(mountRect.width);
    const h = Math.round(mountRect.height);
    if (w <= 0 || h <= 0) return;

    this.renderer.setPixelRatio(this._getOptimalPixelRatio());
    this.renderer.setSize(w, h, false);

    const rect = this.stageEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const stageSize = Math.min(rect.width, rect.height);
    const cx = rect.left - mountRect.left + rect.width / 2;
    const cy = rect.top - mountRect.top + rect.height / 2;

    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    // Tight world span so the complete 11.35-unit board and sculpted rails stay fully visible and centered
    const worldSpan = 11.55;
    this.camDist = (worldSpan * h) / (2 * stageSize * Math.tan(fovRad / 2));

    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
    this.camera.updateProjectionMatrix();
    this._applyCameraTransform();
    this.renderer.render(this.scene, this.camera);
  }

  _applyCameraTransform() {
    const shakeX = this.shakeIntensity > 0.001 ? (Math.random() - 0.5) * this.shakeIntensity : 0;
    const shakeY = this.shakeIntensity > 0.001 ? (Math.random() - 0.5) * this.shakeIntensity : 0;

    this.camera.position.set(
      this.baseCamDir.x * this.camDist + this.parallaxCurrent.x + shakeX,
      this.baseCamDir.y * this.camDist + this.parallaxCurrent.y + shakeY,
      this.baseCamDir.z * this.camDist
    );
    this.camera.lookAt(0, -0.05, 0);
  }

  setPointerParallax(clientX, clientY) {
    if (!this.ready || this.minimized) return;
    const rect = this.mountEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
    this.parallaxTarget.set(nx * 0.35, -ny * 0.22);
  }

  screenToGrid(clientX, clientY) {
    if (!this.ready || this.minimized) return null;
    const rect = this.mountEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.boardPlane, this.hitPoint);
    if (!hit) return null;

    const gx = Math.round(hit.x + 4.5);
    const gz = Math.round(hit.z + 4.5);
    return { x: gx, y: gz, worldX: hit.x, worldZ: hit.z };
  }

  startFloatingPiece(shape, colorIndex, clientX, clientY) {
    if (!this.ready) return;
    this.clearFloatingPiece();

    const mat = this.blockMaterials[colorIndex % this.blockMaterials.length];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [dx, dy] of shape) {
      if (dx < minX) minX = dx;
      if (dx > maxX) maxX = dx;
      if (dy < minY) minY = dy;
      if (dy > maxY) maxY = dy;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    for (const [dx, dy] of shape) {
      const mesh = new THREE.Mesh(this.blockGeo, mat);
      mesh.position.set(dx - cx, 0, dy - cy);
      mesh.castShadow = true;
      this.floatingGroup.add(mesh);
    }

    this.dragActive = true;
    this.updateFloatingPiece(clientX, clientY, true);
  }

  updateFloatingPiece(clientX, clientY, snap = false) {
    if (!this.ready || !this.dragActive || this.minimized) return;
    const rect = this.mountEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.dragPlane, this.hitPoint);
    if (hit) {
      this.dragTargetPos.set(hit.x, DRAG_Y, hit.z);
      if (snap) {
        this.dragCurrentPos.copy(this.dragTargetPos);
        this.floatingGroup.position.copy(this.dragCurrentPos);
      }
    }
  }

  clearFloatingPiece() {
    this.dragActive = false;
    if (!this.floatingGroup) return;
    while (this.floatingGroup.children.length > 0) {
      this.floatingGroup.remove(this.floatingGroup.children[0]);
    }
    this.floatingGroup.rotation.set(0, 0, 0);
    if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
  }

  setPreview(positions, valid, wouldClearSet = null) {
    if (!this.ready) return;

    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const m = this.blockMeshes[y][x];
        if (m && m.userData.baseMat) {
          const isClearingPreview = wouldClearSet && wouldClearSet.has(`${y},${x}`);
          m.material = isClearingPreview ? this.lineHighlightMat : m.userData.baseMat;
        }
      }
    }

    const count = positions ? positions.length : 0;
    const mat = valid ? this.previewValidMat : this.previewInvalidMat;
    let poolIdx = 0;

    if (count > 0) {
      for (let i = 0; i < count; i++) {
        const [x, y] = positions[i];
        if (x < 0 || x >= BOARD_SIZE || y < 0 || y >= BOARD_SIZE) continue;
        let mesh = this.previewPool[poolIdx];
        if (!mesh) {
          mesh = new THREE.Mesh(this.blockGeo, mat);
          this.previewPool.push(mesh);
          this.previewGroup.add(mesh);
        }
        mesh.material = mat;
        mesh.position.set(x - 4.5, BLOCK_Y + 0.04, y - 4.5);
        mesh.scale.set(0.94, 0.94, 0.94);
        mesh.visible = true;
        poolIdx++;
      }
    }

    for (let i = poolIdx; i < this.previewPool.length; i++) {
      this.previewPool[i].visible = false;
    }
  }

  placeBlocks(cells, colorIndex) {
    if (!this.ready) return;
    const mat = this.blockMaterials[colorIndex % this.blockMaterials.length];
    const now = performance.now();

    cells.forEach(([x, y], idx) => {
      if (this.blockMeshes[y][x]) {
        this.blocksGroup.remove(this.blockMeshes[y][x]);
      }
      const mesh = new THREE.Mesh(this.blockGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(x - 4.5, BLOCK_Y + 0.78, y - 4.5);
      mesh.scale.set(0.76, 0.76, 0.76);
      mesh.userData.baseMat = mat;
      mesh.userData.colorIndex = colorIndex;
      this.blocksGroup.add(mesh);
      this.blockMeshes[y][x] = mesh;

      this.placingAnims.push({
        mesh,
        startTime: now + idx * 16,
        duration: 210,
        startY: BLOCK_Y + 0.78,
        targetY: BLOCK_Y,
      });
    });

    this.boardImpulse = -0.09;
    this.renderer.shadowMap.needsUpdate = true;
  }

  clearLines(clearedKeys, combo = 1) {
    if (!this.ready) return;
    const now = performance.now();

    clearedKeys.forEach((key, idx) => {
      const [r, c] = key.split(',').map(Number);
      const mesh = this.blockMeshes[r][c];
      if (!mesh) return;
      this.blockMeshes[r][c] = null;

      const colorIndex = mesh.userData.colorIndex ?? 0;
      this._tempColor.set(BLOCK_PALETTE[colorIndex % BLOCK_PALETTE.length].hex);
      this._spawnBurst(c - 4.5, BLOCK_Y, r - 4.5, this._tempColor, combo >= 2 ? 7 : 5);

      this.clearingAnims.push({
        mesh,
        startTime: now + idx * 9,
        duration: 250,
        rotX: (Math.random() - 0.5) * 9,
        rotZ: (Math.random() - 0.5) * 9,
      });
    });

    this.shakeIntensity = Math.min(0.24, 0.07 + combo * 0.055);
    this.renderer.shadowMap.needsUpdate = true;
  }

  _spawnBurst(wx, wy, wz, color, count) {
    let spawned = 0;
    for (let i = 0; i < MAX_PARTICLES && spawned < count; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      p.x = wx + (Math.random() - 0.5) * 0.42;
      p.y = wy + (Math.random() - 0.5) * 0.25;
      p.z = wz + (Math.random() - 0.5) * 0.42;
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.0 + Math.random() * 3.6;
      p.vx = Math.cos(angle) * speed;
      p.vy = 3.0 + Math.random() * 4.0;
      p.vz = Math.sin(angle) * speed;
      p.rx = Math.random() * Math.PI;
      p.ry = Math.random() * Math.PI;
      p.rz = Math.random() * Math.PI;
      p.vrx = (Math.random() - 0.5) * 14;
      p.vry = (Math.random() - 0.5) * 14;
      p.life = 0;
      p.maxLife = 0.5 + Math.random() * 0.28;
      this.burstMesh.setColorAt(i, color);
      spawned++;
    }
    if (spawned > 0 && this.burstMesh.instanceColor) {
      this.burstMesh.instanceColor.needsUpdate = true;
    }
  }

  syncBoard(grid, colorGrid) {
    if (!this.ready) return;
    this.placingAnims.length = 0;
    this.clearingAnims.length = 0;
    while (this.blocksGroup.children.length > 0) {
      this.blocksGroup.remove(this.blocksGroup.children[0]);
    }
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        this.blockMeshes[y][x] = null;
        if (grid[y][x]) {
          const cIdx = colorGrid ? colorGrid[y][x] : 0;
          const mat = this.blockMaterials[cIdx % this.blockMaterials.length];
          const mesh = new THREE.Mesh(this.blockGeo, mat);
          mesh.position.set(x - 4.5, BLOCK_Y, y - 4.5);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.userData.baseMat = mat;
          mesh.userData.colorIndex = cIdx;
          this.blocksGroup.add(mesh);
          this.blockMeshes[y][x] = mesh;
        }
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  setMinimized(minimized) {
    this.minimized = Boolean(minimized);
    if (this.minimized) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      return;
    }
    if (!document.hidden && this.ready) {
      this.paused = false;
      this.resize();
      this._startLoop();
    }
  }

  _handleVisibilityChange() {
    this.paused = document.hidden;
    if (!this.paused && !this.minimized && this.ready && !this.rafId) {
      this._lastTime = performance.now();
      this._startLoop();
    }
  }

  _handleContextLost(e) {
    e.preventDefault();
    this.paused = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.onContextLost) this.onContextLost();
  }

  _handleContextRestored() {
    this.paused = false;
    this.thumbnailCache.clear();
    if (this.onContextRestored) this.onContextRestored();
    this._lastTime = performance.now();
    this._startLoop();
  }

  _startLoop() {
    if (this.rafId) return;
    this._lastTime = performance.now();
    this.rafId = requestAnimationFrame(this._animate);
  }

  _loop(now) {
    if (this.paused || this.minimized || !this.ready) {
      this.rafId = 0;
      return;
    }
    this.rafId = requestAnimationFrame(this._animate);

    const dt = Math.min(0.05, (now - this._lastTime) / 1000);
    this._lastTime = now;
    this.elapsedTime += dt;

    // 1. Placing animations
    if (this.placingAnims.length > 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    for (let i = this.placingAnims.length - 1; i >= 0; i--) {
      const a = this.placingAnims[i];
      if (now < a.startTime) continue;
      const t = Math.min(1, (now - a.startTime) / a.duration);
      const eased = easeOutBack(t);
      a.mesh.position.y = a.startY + (a.targetY - a.startY) * eased;
      const s = 0.76 + 0.24 * eased;
      a.mesh.scale.set(s, s, s);
      if (t >= 1) {
        a.mesh.position.y = a.targetY;
        a.mesh.scale.set(1, 1, 1);
        this.placingAnims.splice(i, 1);
      }
    }

    // 2. Clearing animations
    if (this.clearingAnims.length > 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    for (let i = this.clearingAnims.length - 1; i >= 0; i--) {
      const a = this.clearingAnims[i];
      if (now < a.startTime) continue;
      const t = Math.min(1, (now - a.startTime) / a.duration);
      const eased = easeOutCubic(t);
      const s = Math.max(0.001, 1 - eased);
      a.mesh.scale.set(s, s, s);
      a.mesh.position.y = BLOCK_Y + Math.sin(t * Math.PI) * 0.52;
      a.mesh.rotation.x += a.rotX * dt;
      a.mesh.rotation.z += a.rotZ * dt;
      if (t >= 1) {
        this.blocksGroup.remove(a.mesh);
        this.clearingAnims.splice(i, 1);
      }
    }

    // 3. Burst particles
    let particlesDirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      particlesDirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        this.burstMesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }
      p.vy -= 14.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;

      const s = 1 - p.life / p.maxLife;
      this._dummy.position.set(p.x, p.y, p.z);
      this._dummy.rotation.set(p.rx, p.ry, p.rz);
      this._dummy.scale.set(s, s, s);
      this._dummy.updateMatrix();
      this.burstMesh.setMatrixAt(i, this._dummy.matrix);
    }
    if (particlesDirty) {
      this.burstMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Subtle hover pulse on visible placement preview blocks
    const pulse = 0.93 + Math.sin(this.elapsedTime * 7) * 0.025;
    for (let i = 0; i < this.previewPool.length; i++) {
      const m = this.previewPool[i];
      if (m.visible) m.scale.set(pulse, pulse, pulse);
    }

    // 5. Floating dragged piece smoothing
    if (this.dragActive) {
      const lerpFactor = 1 - Math.exp(-26 * dt);
      const prevX = this.dragCurrentPos.x;
      const prevZ = this.dragCurrentPos.z;
      this.dragCurrentPos.lerp(this.dragTargetPos, lerpFactor);
      this.floatingGroup.position.copy(this.dragCurrentPos);
      const vx = (this.dragCurrentPos.x - prevX) / Math.max(dt, 0.001);
      const vz = (this.dragCurrentPos.z - prevZ) / Math.max(dt, 0.001);
      this.floatingGroup.rotation.z = THREE.MathUtils.clamp(-vx * 0.012, -0.18, 0.18);
      this.floatingGroup.rotation.x = THREE.MathUtils.clamp(vz * 0.012, -0.18, 0.18);
      this.renderer.shadowMap.needsUpdate = true;
    }

    // 6. Subtle board recoil & camera parallax + shake
    this.boardImpulse *= Math.exp(-12 * dt);
    this.boardGroup.position.y = this.boardImpulse;

    this.parallaxCurrent.lerp(this.parallaxTarget, 1 - Math.exp(-6 * dt));
    this.shakeIntensity *= Math.exp(-14 * dt);
    this._applyCameraTransform();

    if (this.ambientPoints) {
      this.ambientPoints.rotation.y += dt * 0.012;
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.ready = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    document.removeEventListener('visibilitychange', this._onVisibilityChange);

    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener('webglcontextlost', this._onContextLost);
      canvas.removeEventListener('webglcontextrestored', this._onContextRestored);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      this.renderer.dispose();
    }

    if (this.envRT) this.envRT.dispose();
    if (this.pmremGenerator) this.pmremGenerator.dispose();

    this.thumbnailCache.clear();
    this.previewPool = [];
    this.thumbCanvas = null;
    this.thumbCtx = null;
    this.textures.forEach((t) => t.dispose());
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.textures = [];
    this.geometries = [];
    this.materials = [];
  }
}
