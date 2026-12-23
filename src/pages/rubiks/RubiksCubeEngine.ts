import { Easing, Tween, Group as TweenGroup } from '@tweenjs/tween.js';
import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DirectionalLight,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  MOUSE,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  TOUCH,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { playArcadeSfx } from '@/lib/arcadeAudio';
import { isMotionReduced } from '@/lib/juice';
import { createCubieCoordinates, getCubieFaceColors } from './cubeModel';
import {
  belongsToLayer,
  type CubeAxis,
  chooseGestureAxis,
  getResponsiveCameraZoom,
  HALF_PI,
  snapAngle,
  snapCoordinate,
} from './gestureMath';
import { RUBIKS_LIGHTING } from './lighting';
import {
  createRubiksMaterialLibrary,
  disposeRubiksMaterialLibrary,
} from './stickerTexture';

const CUBIE_SIZE = 0.94;
const CUBIE_STEP = 1.04;
const LAYER_EPSILON = 0.12;
const DRAG_LOCK_DISTANCE = 6;
const SCRAMBLE_MOVES = 20;

type Cubie = Mesh<RoundedBoxGeometry>;

interface ActiveDrag {
  angle: number;
  cubie: Cubie;
  normal: Vector3;
  origin: Vector3;
  pointerId: number;
  start: Vector2;
  lastMovePos: Vector2;
  lastMoveAt: number;
  velocityPxPerMs: number;
  axis?: CubeAxis;
  layerCoordinate?: number;
  pivot?: Object3D;
  screenDirection?: Vector2;
  selected?: Cubie[];
}

interface CubeMove {
  axis: CubeAxis;
  layerCoordinate: number;
  angle: number;
}

const NOTATION_MAP: Record<string, { axis: CubeAxis; layer: number; dir: number }> = {
  R: { axis: 'x', layer: 1, dir: -1 },
  L: { axis: 'x', layer: -1, dir: 1 },
  U: { axis: 'y', layer: 1, dir: -1 },
  D: { axis: 'y', layer: -1, dir: 1 },
  F: { axis: 'z', layer: 1, dir: -1 },
  B: { axis: 'z', layer: -1, dir: 1 },
};

const BOX_FACE_NORMALS: Vector3[] = [
  new Vector3(1, 0, 0),
  new Vector3(-1, 0, 0),
  new Vector3(0, 1, 0),
  new Vector3(0, -1, 0),
  new Vector3(0, 0, 1),
  new Vector3(0, 0, -1),
];

export type RubiksStatusCode =
  | 'init'
  | 'webglError'
  | 'ready'
  | 'scrambling'
  | 'scrambled'
  | 'turning'
  | 'aligning'
  | 'solved';

interface EngineOptions {
  onBusyChange?: (busy: boolean) => void;
  onStatusChange?: (status: string) => void;
  onStatusCodeChange?: (code: RubiksStatusCode) => void;
  onMoveCountChange?: (count: number) => void;
  onFirstMove?: () => void;
  onScrambleNotation?: (notation: string) => void;
  onSolvedChange?: (solved: boolean) => void;
}

const STATUS_ZH: Record<RubiksStatusCode, string> = {
  init: '正在初始化',
  webglError: '设备不支持 WebGL，无法渲染 3D 场景',
  ready: '可操作',
  scrambling: '正在打乱',
  scrambled: '打乱完成',
  turning: '转动中',
  aligning: '自动对齐',
  solved: '已复原',
};

export class RubiksCubeEngine {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(36, 1, 0.1, 100);
  private readonly renderer = new WebGLRenderer({
    alpha: false,
    antialias: true,
    powerPreference: 'high-performance',
  });
  private readonly controls = new OrbitControls(
    this.camera,
    this.renderer.domElement,
  );
  private readonly raycaster = new Raycaster();
  private readonly pointerNdc = new Vector2();
  private readonly tweens = new TweenGroup();
  private readonly geometry = new RoundedBoxGeometry(
    CUBIE_SIZE,
    CUBIE_SIZE,
    CUBIE_SIZE,
    4,
    0.075,
  );
  private readonly materials = createRubiksMaterialLibrary(this.renderer);
  private readonly floorGeometry = new PlaneGeometry(80, 80);
  private readonly floorMaterial = new MeshStandardMaterial({
    color: '#111827',
    metalness: 0.05,
    roughness: 0.82,
  });
  private readonly resizeObserver: ResizeObserver;
  private cubies: Cubie[] = [];
  private activeDrag: ActiveDrag | null = null;
  private activePivot: Object3D | null = null;
  private animationFrame = 0;
  private busy = false;
  private paused = false;
  private scrambleLength = SCRAMBLE_MOVES;
  private operationToken = 0;
  private moveHistory: CubeMove[] = [];
  private scrambling = false;
  private dirty = true;
  private hasMovedSinceScramble = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly options: EngineOptions = {},
  ) {
    this.configureRenderer();
    this.configureScene();
    this.configureControls();
    this.buildCubies();
    this.bindEvents();

    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(host);
    this.resize();
    this.animationFrame = requestAnimationFrame(this.render);
  }

  private emitStatus(code: RubiksStatusCode): void {
    this.options.onStatusCodeChange?.(code);
    this.options.onStatusChange?.(STATUS_ZH[code]);
  }

  scramble = (moves = SCRAMBLE_MOVES): void => {
    if (this.busy || this.paused) return;
    this.scrambleLength = Math.max(1, Math.min(100, Math.floor(moves)));

    // Build clean WCA-style scramble sequence avoiding consecutive same-face repeats
    const faces = Object.keys(NOTATION_MAP);
    const suffixes = ['', "'", '2'];
    const seq: string[] = [];
    let prevFace = '';
    for (let i = 0; i < this.scrambleLength; i++) {
      const choices = faces.filter((f) => f !== prevFace);
      const face = choices[Math.floor(Math.random() * choices.length)];
      prevFace = face;
      seq.push(face + suffixes[Math.floor(Math.random() * suffixes.length)]);
    }

    const token = ++this.operationToken;
    this.scrambling = true;
    this.hasMovedSinceScramble = false;
    this.clearHistory();
    this.setBusy(true);
    this.emitStatus('scrambling');
    this.options.onScrambleNotation?.(seq.join(' '));
    this.dirty = true;
    this.runScrambleSequence(seq, 0, token);
  };

  /** Apply a WCA notation move such as "R", "U'", "F2". */
  applyNotationMove = (notation: string): void => {
    if (this.busy || this.paused || this.scrambling) return;
    const base = notation[0]?.toUpperCase();
    const spec = base ? NOTATION_MAP[base] : undefined;
    if (!spec) return;
    const suffix = notation.slice(1);
    const turns = suffix === '2' ? 2 : 1;
    const dir = suffix === "'" ? -spec.dir : spec.dir;
    const angle = dir * turns * HALF_PI;
    const layerCoordinate = spec.layer * CUBIE_STEP;

    this.notifyFirstMove();
    this.setBusy(true);
    this.emitStatus('turning');
    playArcadeSfx('turn', { pitch: turns === 2 ? 2 : 0 });
    const selected = this.selectLayer(spec.axis, layerCoordinate);
    const pivot = this.attachLayerToPivot(selected);
    this.activePivot = pivot;
    this.dirty = true;
    const duration = isMotionReduced() ? 20 : turns === 2 ? 210 : 145;
    this.animatePivot(pivot, selected, spec.axis, 0, angle, duration, () => {
      this.moveHistory.push({ axis: spec.axis, layerCoordinate, angle });
      this.options.onMoveCountChange?.(this.moveHistory.length);
      this.controls.enabled = true;
      this.setBusy(false);
      this.afterLayerSettled(true);
    });
  };

  reset = (): void => {
    this.operationToken++;
    this.tweens.removeAll();
    this.cancelPointerDrag();
    this.clearCubies();
    this.buildCubies();
    this.controls.reset();
    this.scrambling = false;
    this.hasMovedSinceScramble = false;
    this.clearHistory();
    this.setBusy(false);
    this.options.onScrambleNotation?.('');
    this.dirty = true;
    this.emitStatus('solved');
    this.options.onSolvedChange?.(true);
  };

  undo = (): void => {
    if (this.paused || this.busy || this.scrambling) return;
    const last = this.moveHistory.pop();
    if (!last) return;
    this.options.onMoveCountChange?.(this.moveHistory.length);
    this.setBusy(true);
    this.emitStatus('aligning');
    playArcadeSfx('turn', { pitch: -1, intensity: 0.7 });
    const selected = this.selectLayer(last.axis, last.layerCoordinate);
    const pivot = this.attachLayerToPivot(selected);
    this.activePivot = pivot;
    this.dirty = true;
    this.animatePivot(
      pivot,
      selected,
      last.axis,
      0,
      -last.angle,
      isMotionReduced() ? 20 : 150,
      () => {
        this.controls.enabled = true;
        this.setBusy(false);
        this.afterLayerSettled(false);
      },
    );
  };

  setPaused = (paused: boolean): void => {
    this.paused = paused;
    this.controls.enabled = !paused && !this.busy;
    for (const tween of this.tweens.getAll()) {
      if (paused) tween.pause();
      else tween.resume();
    }
    this.dirty = true;
  };

  getSnapshot = () => ({
    busy: this.busy,
    scrambling: this.scrambling,
    moves: this.moveHistory.length,
    cubies: this.cubies.map((cubie) => ({
      position: cubie.position.toArray(),
      rotation: cubie.quaternion.toArray(),
    })),
  });

  getMoveCount = (): number => this.moveHistory.length;

  dispose(): void {
    cancelAnimationFrame(this.animationFrame);
    this.operationToken++;
    this.tweens.removeAll();
    this.resizeObserver.disconnect();
    this.unbindEvents();
    this.controls.dispose();
    this.clearCubies();
    this.geometry.dispose();
    this.floorGeometry.dispose();
    this.floorMaterial.dispose();
    disposeRubiksMaterialLibrary(this.materials);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private notifyFirstMove(): void {
    if (!this.hasMovedSinceScramble && !this.scrambling) {
      this.hasMovedSinceScramble = true;
      this.options.onFirstMove?.();
    }
  }

  private configureRenderer(): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.className = 'rubiks-canvas';
    this.renderer.domElement.setAttribute('aria-label', 'Interactive 3D Rubik\'s Cube');
    this.renderer.domElement.setAttribute('role', 'img');
    this.renderer.domElement.style.touchAction = 'none';
    this.host.appendChild(this.renderer.domElement);
  }

  private configureScene(): void {
    this.scene.background = new Color('#090e18');

    this.camera.position.set(6.2, 5.1, 7.2);
    this.camera.lookAt(0, 0, 0);

    const ambient = new AmbientLight(
      RUBIKS_LIGHTING.ambient.color,
      RUBIKS_LIGHTING.ambient.intensity,
    );
    this.scene.add(ambient);

    const keyLight = new DirectionalLight(
      RUBIKS_LIGHTING.key.color,
      RUBIKS_LIGHTING.key.intensity,
    );
    keyLight.position.set(...RUBIKS_LIGHTING.key.position);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -5;
    keyLight.shadow.camera.right = 5;
    keyLight.shadow.camera.top = 5;
    keyLight.shadow.camera.bottom = -5;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 24;
    keyLight.shadow.bias = -0.00035;

    const fillLight = new DirectionalLight(
      RUBIKS_LIGHTING.fill.color,
      RUBIKS_LIGHTING.fill.intensity,
    );
    fillLight.position.set(...RUBIKS_LIGHTING.fill.position);
    fillLight.castShadow = false;
    this.scene.add(keyLight, keyLight.target, fillLight, fillLight.target);

    const floor = new Mesh(this.floorGeometry, this.floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.72;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  private configureControls(): void {
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 12;
    this.controls.minPolarAngle = 0.2;
    this.controls.maxPolarAngle = Math.PI - 0.2;
    this.controls.target.set(0, 0, 0);

    // Dragging directly on the cube turns a layer; dragging on the background orbits!
    this.controls.mouseButtons.LEFT = MOUSE.ROTATE;
    this.controls.mouseButtons.MIDDLE = MOUSE.DOLLY;
    this.controls.mouseButtons.RIGHT = MOUSE.ROTATE;
    this.controls.touches.ONE = TOUCH.ROTATE;
    this.controls.touches.TWO = TOUCH.DOLLY_ROTATE;
    this.controls.addEventListener('change', () => {
      this.dirty = true;
    });
    this.controls.update();
    this.controls.saveState();
  }

  private buildCubies(): void {
    for (const coordinate of createCubieCoordinates()) {
      const colors = getCubieFaceColors(coordinate);
      const faceMaterials = colors.map((color) => {
        const material = this.materials.get(color);
        if (!material) throw new Error(`Missing rubiks material: ${color}`);
        return material;
      });
      const cubie = new Mesh(this.geometry, faceMaterials);
      cubie.position.set(
        coordinate.x * CUBIE_STEP,
        coordinate.y * CUBIE_STEP,
        coordinate.z * CUBIE_STEP,
      );
      cubie.castShadow = true;
      cubie.receiveShadow = true;
      cubie.userData.isCubie = true;
      cubie.userData.faceColors = colors;
      this.cubies.push(cubie);
      this.scene.add(cubie);
    }
  }

  private clearCubies(): void {
    for (const cubie of this.cubies) {
      cubie.removeFromParent();
    }
    this.cubies = [];
    this.activePivot?.removeFromParent();
    this.activePivot = null;
  }

  private bindEvents(): void {
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    canvas.addEventListener('pointermove', this.handlePointerMove);
    canvas.addEventListener('pointerup', this.handlePointerUp);
    canvas.addEventListener('pointercancel', this.handlePointerUp);
    canvas.addEventListener('contextmenu', this.preventContextMenu);
  }

  private unbindEvents(): void {
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.handlePointerDown);
    canvas.removeEventListener('pointermove', this.handlePointerMove);
    canvas.removeEventListener('pointerup', this.handlePointerUp);
    canvas.removeEventListener('pointercancel', this.handlePointerUp);
    canvas.removeEventListener('contextmenu', this.preventContextMenu);
  }

  private readonly preventContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.busy || this.activeDrag) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = this.raycaster.intersectObjects(this.cubies, false)[0];
    // Background drag falls straight through to OrbitControls!
    if (!hit?.face || !(hit.object instanceof Mesh)) return;

    const normal = hit.face.normal
      .clone()
      .transformDirection(hit.object.matrixWorld)
      .normalize();

    const now = performance.now();
    this.activeDrag = {
      angle: 0,
      cubie: hit.object as Cubie,
      normal,
      origin: hit.point.clone(),
      pointerId: event.pointerId,
      start: new Vector2(event.clientX, event.clientY),
      lastMovePos: new Vector2(event.clientX, event.clientY),
      lastMoveAt: now,
      velocityPxPerMs: 0,
    };
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const drag = this.activeDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;

    const now = performance.now();
    const pointerDelta = new Vector2(
      event.clientX - drag.start.x,
      event.clientY - drag.start.y,
    );

    if (!drag.axis) {
      if (pointerDelta.length() < DRAG_LOCK_DISTANCE) return;

      const rect = this.renderer.domElement.getBoundingClientRect();
      const match = chooseGestureAxis({
        camera: this.camera,
        drag: pointerDelta,
        normal: drag.normal,
        origin: drag.origin,
        viewport: { height: rect.height, width: rect.width },
      });
      const cubieWorldPosition = drag.cubie.getWorldPosition(new Vector3());
      const layerCoordinate = snapCoordinate(
        cubieWorldPosition[match.axis],
        CUBIE_STEP,
      );
      const selected = this.selectLayer(match.axis, layerCoordinate);
      const pivot = this.attachLayerToPivot(selected);

      drag.axis = match.axis;
      drag.layerCoordinate = layerCoordinate;
      drag.screenDirection = match.screenDirection;
      drag.selected = selected;
      drag.pivot = pivot;
      this.activePivot = pivot;
      this.emitStatus('turning');
    }

    if (!drag.axis || !drag.pivot || !drag.screenDirection) return;

    const stepDelta = new Vector2(
      event.clientX - drag.lastMovePos.x,
      event.clientY - drag.lastMovePos.y,
    );
    const dtMs = Math.max(1, now - drag.lastMoveAt);
    drag.velocityPxPerMs =
      stepDelta.dot(drag.screenDirection) / dtMs;
    drag.lastMovePos.set(event.clientX, event.clientY);
    drag.lastMoveAt = now;

    const quarterTurnPixels = MathUtils.clamp(
      Math.min(
        this.renderer.domElement.clientWidth,
        this.renderer.domElement.clientHeight,
      ) * 0.22,
      96,
      180,
    );
    drag.angle = MathUtils.clamp(
      pointerDelta.dot(drag.screenDirection) * (HALF_PI / quarterTurnPixels),
      -Math.PI * 2,
      Math.PI * 2,
    );
    drag.pivot.rotation[drag.axis] = drag.angle;
    this.dirty = true;
    event.preventDefault();
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const drag = this.activeDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;

    if (
      !drag.axis ||
      !drag.pivot ||
      !drag.selected ||
      !drag.screenDirection ||
      drag.layerCoordinate === undefined
    ) {
      this.cancelPointerDrag();
      return;
    }

    const { axis, pivot, selected, layerCoordinate } = drag;
    let targetAngle = snapAngle(drag.angle);
    // Flick velocity boost: a brisk swipe snaps forward even below 45°!
    if (
      Math.abs(targetAngle) < 1e-6 &&
      Math.abs(drag.velocityPxPerMs) > 0.32 &&
      Math.abs(drag.angle) > 0.14
    ) {
      targetAngle = Math.sign(drag.velocityPxPerMs) * HALF_PI;
    }

    this.activeDrag = null;
    this.releasePointer(event.pointerId);
    this.setBusy(true);
    this.emitStatus('aligning');
    if (Math.abs(targetAngle) > 1e-6) {
      playArcadeSfx('turn', { pitch: targetAngle > 0 ? 1 : -1 });
      this.notifyFirstMove();
    }

    this.dirty = true;
    this.animatePivot(
      pivot,
      selected,
      axis,
      drag.angle,
      targetAngle,
      isMotionReduced() ? 20 : 165,
      () => {
        this.controls.enabled = true;
        this.setBusy(false);
        if (Math.abs(targetAngle) > 1e-6) {
          this.moveHistory.push({ axis, layerCoordinate, angle: targetAngle });
          this.options.onMoveCountChange?.(this.moveHistory.length);
        }
        this.afterLayerSettled(true);
      },
    );
  };

  private selectLayer(axis: CubeAxis, layerCoordinate: number): Cubie[] {
    this.scene.updateMatrixWorld(true);
    return this.cubies.filter((cubie) =>
      belongsToLayer(
        cubie.getWorldPosition(new Vector3()),
        axis,
        layerCoordinate,
        LAYER_EPSILON,
      ),
    );
  }

  private attachLayerToPivot(selected: Cubie[]): Object3D {
    const pivot = new Object3D();
    this.scene.add(pivot);
    pivot.updateMatrixWorld(true);
    for (const cubie of selected) pivot.attach(cubie);
    return pivot;
  }

  private animatePivot(
    pivot: Object3D,
    selected: Cubie[],
    axis: CubeAxis,
    from: number,
    to: number,
    duration: number,
    onComplete: () => void,
  ): void {
    const state = { angle: from };
    pivot.rotation[axis] = from;

    new Tween(state, this.tweens)
      .to({ angle: to }, duration)
      .easing(Easing.Cubic.Out)
      .onUpdate(() => {
        pivot.rotation[axis] = state.angle;
        this.dirty = true;
      })
      .onComplete(() => {
        this.detachLayerFromPivot(pivot, selected);
        this.dirty = true;
        onComplete();
      })
      .start();
  }

  private detachLayerFromPivot(pivot: Object3D, selected: Cubie[]): void {
    pivot.updateMatrixWorld(true);
    for (const cubie of selected) this.scene.attach(cubie);
    pivot.removeFromParent();
    if (this.activePivot === pivot) this.activePivot = null;

    for (const cubie of this.cubies) {
      cubie.position.set(
        snapCoordinate(cubie.position.x, CUBIE_STEP),
        snapCoordinate(cubie.position.y, CUBIE_STEP),
        snapCoordinate(cubie.position.z, CUBIE_STEP),
      );
      cubie.rotation.set(
        snapAngle(cubie.rotation.x),
        snapAngle(cubie.rotation.y),
        snapAngle(cubie.rotation.z),
      );
      cubie.updateMatrixWorld(true);
    }
  }

  private runScrambleSequence(
    seq: string[],
    index: number,
    token: number,
  ): void {
    if (token !== this.operationToken) return;
    if (index >= seq.length) {
      this.scrambling = false;
      this.setBusy(false);
      this.emitStatus('scrambled');
      this.options.onSolvedChange?.(false);
      return;
    }

    const move = seq[index];
    const spec = NOTATION_MAP[move[0]];
    if (!spec) {
      this.runScrambleSequence(seq, index + 1, token);
      return;
    }
    const suffix = move.slice(1);
    const dir = suffix === "'" ? -spec.dir : spec.dir;
    const turns = suffix === '2' ? 2 : 1;
    const layerCoordinate = spec.layer * CUBIE_STEP;
    const selected = this.selectLayer(spec.axis, layerCoordinate);
    const pivot = this.attachLayerToPivot(selected);
    this.activePivot = pivot;
    const dur = isMotionReduced() ? 15 : turns === 2 ? 120 : 82;

    this.animatePivot(
      pivot,
      selected,
      spec.axis,
      0,
      dir * turns * HALF_PI,
      dur,
      () => this.runScrambleSequence(seq, index + 1, token),
    );
  }

  private clearHistory(): void {
    this.moveHistory = [];
    this.options.onMoveCountChange?.(0);
  }

  /**
   * True sticker-based solve detection: checks that every outer face of the cube
   * has a single uniform sticker color along its world normal — regardless of
   * rotated center pieces or whole-cube orientation!
   */
  private isSolved(): boolean {
    const faceColors = new Map<string, Set<string>>();
    const tmpNormal = new Vector3();
    for (const cubie of this.cubies) {
      const colors = cubie.userData.faceColors as string[] | undefined;
      if (!colors) return false;
      for (let i = 0; i < 6; i++) {
        const col = colors[i];
        if (!col || col === 'internal' || col === 'black' || col === 'core') {
          continue;
        }
        tmpNormal.copy(BOX_FACE_NORMALS[i]).applyQuaternion(cubie.quaternion);
        const ax = Math.abs(tmpNormal.x);
        const ay = Math.abs(tmpNormal.y);
        const az = Math.abs(tmpNormal.z);
        const key =
          ax >= ay && ax >= az
            ? tmpNormal.x > 0
              ? '+X'
              : '-X'
            : ay >= ax && ay >= az
              ? tmpNormal.y > 0
                ? '+Y'
                : '-Y'
              : tmpNormal.z > 0
                ? '+Z'
                : '-Z';
        let set = faceColors.get(key);
        if (!set) {
          set = new Set();
          faceColors.set(key, set);
        }
        set.add(col);
      }
    }
    if (faceColors.size !== 6) return false;
    for (const set of faceColors.values()) {
      if (set.size !== 1) return false;
    }
    return true;
  }

  private afterLayerSettled(_playerMove: boolean): void {
    if (this.scrambling) return;
    if (this.isSolved()) {
      this.clearHistory();
      this.emitStatus('solved');
      this.options.onSolvedChange?.(true);
      return;
    }
    this.emitStatus('ready');
    this.options.onSolvedChange?.(false);
  }

  private cancelPointerDrag(): void {
    const pointerId = this.activeDrag?.pointerId;
    this.activeDrag = null;
    this.controls.enabled = true;
    if (pointerId !== undefined) this.releasePointer(pointerId);
  }

  private releasePointer(pointerId: number): void {
    const canvas = this.renderer.domElement;
    if (canvas.hasPointerCapture(pointerId)) {
      canvas.releasePointerCapture(pointerId);
    }
  }

  private setBusy(busy: boolean): void {
    if (this.busy === busy) return;
    this.busy = busy;
    this.options.onBusyChange?.(busy);
  }

  private readonly resize = (): void => {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.camera.aspect = width / height;
    this.camera.zoom = getResponsiveCameraZoom(this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.dirty = true;
  };

  private readonly render = (time: number): void => {
    this.animationFrame = requestAnimationFrame(this.render);
    let needsDraw = this.dirty;
    if (!this.paused) {
      if (this.tweens.getAll().length > 0) {
        this.tweens.update(time);
        needsDraw = true;
      }
      if (this.controls.update()) {
        needsDraw = true;
      }
    }
    if (needsDraw) {
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    }
  };
}
