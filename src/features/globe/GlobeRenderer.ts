/**
 * The WebGL side of the globe: scene, textures, overlay meshes, picking, labels and the frame loop. Imperative and
 * framework-free; the React component creates one, calls its methods, and disposes it on unmount. Browser only:
 * nothing here runs on the server.
 *
 * What it owns
 *   Earth, cloud shell, atmosphere glow          built once; textures are loaded from same-origin files.
 *   overlay meshes                               built lazily, once per feature, cached, released on dispose.
 *   camera pose                                  a CameraController (camera.ts); the globe is rotated, not the camera.
 *   frame loop                                   renders only while something moves or changed, so a held view is idle.
 *
 * It never contacts a network: textures come from /globe/*.jpg|png on this origin, through three.js's image loader.
 */

import {
  BackSide,
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  LoadingManager,
  Mesh,
  MeshBasicMaterial,
  NoColorSpace,
  PerspectiveCamera,
  Quaternion,
  RingGeometry,
  Raycaster,
  Scene,
  ShaderMaterial,
  ShapeUtils,
  SphereGeometry,
  SRGBColorSpace,
  Sphere,
  Texture,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { CameraController, IDLE_POSE_LAT, type FlightKind } from "./camera";
import {
  angularDistance,
  clamp,
  distanceForBox,
  boxCentre,
  faceRotation,
  homeDistance,
  lngLatToVector,
  MAX_DIST,
  MIN_DIST,
  smootherstep,
  vectorToLngLat,
  type Pose,
} from "./geo-math";
import { CLOUD_FRAGMENT, CLOUD_VERTEX, EARTH_FRAGMENT, EARTH_VERTEX, GLOW_FRAGMENT, GLOW_VERTEX } from "./shaders";
import { decodeGeometry, inBox, type LngLat, pointInPolygons, type Polygon, spreadInside } from "./shapes";
import { BLOCK_STYLE, DISTRICT_STYLE, HOVER_COLOUR, SELECTED_COLOUR, type StateStyle } from "./styles";
import type { BBox, GlobeOverlay, OverlayBlock, OverlayDistrict, Phase, UnitState } from "./types";

export type FeatureRef = { kind: "state" | "district" | "block"; id: string };

/**
 * How one outline is painted while a segment or a "colour by" is active (features/globe/segments.ts builds them).
 * Keyed `${kind}:${id}`. An outline with no entry keeps its provisional-link style from styles.ts.
 */
export interface FeaturePaint {
  fill: string;
  /** The fill opacity once revealed, before hover and selection emphasis. */
  fillOpacity: number;
  /** Multiplies the edge opacity: below 1 for outlines outside the segment. */
  edgeScale: number;
  /** Outside the segment: its name label is not shown. */
  muted: boolean;
}

export interface RendererEvents {
  onPhase(phase: Phase): void;
  onArrive(kind: FlightKind): void;
  onHover(ref: FeatureRef | null): void;
  /** A click or tap. `null` means the globe itself or empty space. */
  onPick(ref: FeatureRef | null): void;
  onContextLost(): void;
}

export interface RendererOptions {
  reducedMotion: boolean;
}

export const FOV = 32;

/** How much of the shorter side of the stage the whole Earth fills at rest. The glow reaches a little beyond it. */
export const HOME_FILL = 0.88;

// Layering. Every overlay sits at one radius, just above the sphere, and render order stacks them. Separate radii
// would shift the layers against each other (parallax) when the camera is close: at the closest zoom a height
// difference of 0.002 is a visible fraction of the screen. The margin only has to clear the sphere's own facets
// (about 1.3e-4 at this tessellation) and the flat fill triangles' dip between vertices.
const R_DISTRICT_FILL = 1.0008;
const R_DISTRICT_EDGE = 1.0008;
const R_BLOCK_FILL = 1.0008;
const R_BLOCK_EDGE = 1.0008;
const R_HIGHLIGHT = 1.0008;
/**
 * Where map pins and place names are pinned: on the outlines' own surface. Zoomed in, the camera is only ~0.012 above
 * the globe, so anything raised even 0.004 is drawn ~40% further from the screen centre than the outline under it,
 * which threw pins over the border into the next block.
 */
const R_ON_MAP = R_BLOCK_FILL;

const REVEAL_SECONDS = 1.4;
const HIDE_SECONDS = 0.45;

const SUN = new Vector3(-0.55, 0.38, 0.75).normalize();

type LayerName = "districts" | "blocks";

interface FeatureObject {
  ref: FeatureRef;
  name: string;
  state: UnitState;
  style: StateStyle;
  polygons: Polygon[];
  bbox: BBox;
  anchor: readonly [number, number] | null;
  radius: number;
  fill: Mesh;
  fillMaterial: MeshBasicMaterial;
  edges: LineSegments;
  edgeMaterial: LineBasicMaterial;
  edgeVertexCount: number;
  highlightGeometry: LineSegmentsGeometry | null;
  /** Paint the feature is easing towards (segments.ts), and how far it has got. */
  colourTarget: Color;
  opacityTarget: number;
  opacityNow: number;
  edgeScaleTarget: number;
  edgeScaleNow: number;
  muted: boolean;
}

interface Layer {
  name: LayerName;
  group: Group;
  features: FeatureObject[];
  /** 0 hidden, 1 fully revealed. */
  progress: number;
  target: 0 | 1;
  /** Seconds the current reveal or hide has run. */
  elapsed: number;
  startProgress: number;
  /** Per-feature start delay in 0..1 of the reveal, so outlines draw one after another. */
  stagger: Map<string, number>;
  /** Fill dimming applied to the layer's features while it is only context. */
  dim: number;
  dimTarget: number;
}

/** The white glow behind map lettering: crisp near the letters, soft further out. */
const LABEL_HALO = "0 0 1px #fff, 0 0 2px #fff, 0 0 2px #fff, 0 0 4px rgba(255,255,255,0.85)";
/** A name in a faded (filtered-out) area: quiet light lettering on the dimmed ground, no glow. */
const LABEL_MUTED_SHADOW = "0 1px 2px rgba(15,23,42,0.55)";

interface LabelItem {
  element: HTMLElement;
  feature: FeatureObject;
  radius: number;
  /** Measured size on screen (px), read once the label is laid out. */
  size: [number, number] | null;
  /** A thinned copy of the area's outline (lng, lat), used to find the state's edge when a name moves outside it. */
  outline: Array<readonly [number, number]> | null;
}

/** At most this many outline points per area are projected when a district name has to be called out. */
const CALLOUT_OUTLINE_POINTS = 48;

/** Every n-th point of the outer rings, keeping about `target` points in all. */
function thinOutline(polygons: readonly Polygon[], target: number): Array<readonly [number, number]> {
  const total = polygons.reduce((sum, polygon) => sum + polygon.outer.length, 0);
  const every = Math.max(1, Math.ceil(total / target));
  const points: Array<readonly [number, number]> = [];
  for (const polygon of polygons) {
    for (let i = 0; i < polygon.outer.length; i += every) points.push([polygon.outer[i][0], polygon.outer[i][1]]);
  }
  return points;
}

/** One person on a pop-up card. */
export interface PinPerson {
  name: string;
  /** The role as it is shown, e.g. "Area Sales Manager". */
  role: string;
  /** Icon colour. */
  colour: string;
}

/** A pop-up card at a place listing its people by name. `colour` is the staffing colour of the place. */
export interface Pin {
  /** "card": a list of names under a place (hover). "person": one map pin for one person (a selected block). */
  kind?: "card" | "person";
  /** The glyph on a "person" pin: a person (sales team, the default) or a shop (a dealer, retailer, ...). */
  icon?: "person" | "shop";
  /** Pop-in delay in milliseconds, so a block's pins drop one after another. */
  delay?: number;
  /**
   * A "person" pin's block id. The renderer then stands the pin inside that block's outline (spread with the block's
   * other pins), and `lng` / `lat` are only used until the outline is drawn.
   */
  within?: string;
  key: string;
  lng: number;
  lat: number;
  title: string;
  count: number;
  colour: string;
  people: PinPerson[] | null;
}



export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function loadTexture(manager: LoadingManager, url: string, colour: typeof SRGBColorSpace | typeof NoColorSpace): Promise<Texture> {
  return new Promise((resolve, reject) => {
    new TextureLoader(manager).load(
      url,
      (texture) => {
        texture.colorSpace = colour;
        resolve(texture);
      },
      undefined,
      () => reject(new Error(`Could not load ${url}`)),
    );
  });
}

export class GlobeRenderer {
  readonly camera: CameraController;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly view: PerspectiveCamera;
  private readonly earth = new Group();
  private readonly labelLayer: HTMLDivElement;
  /** Thin lines from a district to its name when the name sits outside the state. */
  private readonly leaderHalo: SVGPathElement;
  private readonly leaderLine: SVGPathElement;
  private readonly leaderDots: SVGPathElement;
  private readonly textures: Texture[] = [];
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly layers: Record<LayerName, Layer>;
  private readonly clouds: Mesh;
  private readonly cloudMaterial: ShaderMaterial;
  private readonly glowMaterial: ShaderMaterial;
  private readonly raycaster = new Raycaster();
  private readonly sphere = new Sphere(new Vector3(), 1);
  private readonly highlights: { hover: LineSegments2; focus: LineSegments2; selected: LineSegments2 };
  private readonly featureById = new Map<string, FeatureObject>();
  private readonly resizeObserver: ResizeObserver;
  private readonly intersection: IntersectionObserver;
  private readonly labels: LabelItem[] = [];
  private readonly pinLayer: HTMLDivElement;
  /** `card`: a person pin's name card, hidden while it would overlap an earlier pin's card. */
  private pins: Array<{ pin: Pin; element: HTMLElement; lng: number; lat: number; placed: boolean; card?: HTMLElement }> = [];
  /** Pin spots inside a block's outline, by `${blockId}:${count}`; hovering elsewhere re-sets the pins, not the spots. */
  private readonly pinSpots = new Map<string, LngLat[]>();

  /** The validated, joined outlines. Null until the outline file has loaded and passed validation. */
  private overlay: GlobeOverlay | null = null;
  /** Segment paint, keyed `${kind}:${id}`; null for the plain provisional-link colours. */
  private paint: ReadonlyMap<string, FeaturePaint> | null = null;
  private readonly events: RendererEvents;
  private readonly host: HTMLElement;
  private raf = 0;
  private last = 0;
  private dirty = true;
  private onScreen = true;
  private disposed = false;
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private slowFrames = 0;
  private frameCount = 0;
  private hovered: FeatureRef | null = null;
  private focused: FeatureRef | null = null;
  private selected: FeatureRef | null = null;
  private blocksDistrictId: string | null = null;
  private labelMode: "none" | "districts" | "blocks" = "none";
  private drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  private reportedPhase: Phase = "idle";
  private marker: { group: Group; ring: Mesh; ref: FeatureRef; lng: number; lat: number; label: HTMLElement } | null = null;
  private markerOn = false;
  private clock = 0;
  private frameInfoAt = 0;

  /** Cheap read-outs for the page's data attributes and tests. */
  info = { lng: 0, lat: 0, dist: 0, phase: "idle" as Phase, frames: 0, pixelRatio: 1, textureSize: "" };

  private constructor(
    host: HTMLElement,
    renderer: WebGLRenderer,
    events: RendererEvents,
    options: RendererOptions,
    textures: { day: Texture; ocean: Texture; clouds: Texture },
    textureSize: string,
  ) {
    this.host = host;
    this.renderer = renderer;
    this.events = events;
    this.view = new PerspectiveCamera(FOV, 1, 0.002, 200);
    this.textures.push(textures.day, textures.ocean, textures.clouds);
    this.camera = new CameraController({ lng: 40, lat: IDLE_POSE_LAT, dist: homeDistance(FOV, 1.4) }, { reducedMotion: options.reducedMotion });
    this.info.textureSize = textureSize;

    const canvas = renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "pan-y";
    host.appendChild(canvas);

    this.labelLayer = document.createElement("div");
    this.labelLayer.className = "pointer-events-none absolute inset-0 overflow-hidden";
    this.labelLayer.setAttribute("aria-hidden", "true");
    // Parsed as HTML so the SVG elements get their namespace without the namespace URL appearing in the source.
    const leaders = document.createElement("div");
    leaders.className = "absolute inset-0";
    leaders.dataset.testid = "globe-label-leaders";
    leaders.innerHTML =
      '<svg class="h-full w-full overflow-visible">' +
      '<path fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="3" stroke-linecap="round"></path>' +
      '<path fill="none" stroke="rgba(15,23,42,0.85)" stroke-width="1.1" stroke-linecap="round"></path>' +
      '<path fill="rgba(15,23,42,0.9)" stroke="#fff" stroke-width="1.2"></path>' +
      "</svg>";
    [this.leaderHalo, this.leaderLine, this.leaderDots] = Array.from(leaders.querySelectorAll("path"));
    this.labelLayer.appendChild(leaders);
    host.appendChild(this.labelLayer);
    this.pinLayer = document.createElement("div");
    this.pinLayer.className = "pointer-events-none absolute inset-0 overflow-hidden";
    this.pinLayer.dataset.testid = "globe-pins";
    host.appendChild(this.pinLayer);

    // Earth.
    const earthMaterial = new ShaderMaterial({
      vertexShader: EARTH_VERTEX,
      fragmentShader: EARTH_FRAGMENT,
      uniforms: {
        uDay: { value: textures.day },
        uOcean: { value: textures.ocean },
        uSunDir: { value: SUN.clone() },
      },
    });
    const earthGeometry = new SphereGeometry(1, 192, 128);
    const earthMesh = new Mesh(earthGeometry, earthMaterial);
    earthMesh.renderOrder = 0;
    this.earth.add(earthMesh);
    this.disposables.push(earthGeometry, earthMaterial);

    // Clouds: a 2001 composite, drawn only as atmosphere, fading out as the camera comes close.
    this.cloudMaterial = new ShaderMaterial({
      vertexShader: CLOUD_VERTEX,
      fragmentShader: CLOUD_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: { uClouds: { value: textures.clouds }, uSunDir: { value: SUN.clone() }, uOpacity: { value: 0.5 } },
    });
    const cloudGeometry = new SphereGeometry(1.011, 96, 72);
    this.clouds = new Mesh(cloudGeometry, this.cloudMaterial);
    this.clouds.renderOrder = 1;
    this.earth.add(this.clouds);
    this.disposables.push(cloudGeometry, this.cloudMaterial);

    // Atmosphere: lives outside the rotating group so it is always symmetric about the view.
    this.glowMaterial = new ShaderMaterial({
      vertexShader: GLOW_VERTEX,
      fragmentShader: GLOW_FRAGMENT,
      side: BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: { uSunDir: { value: SUN.clone() }, uThickness: { value: 0.16 }, uFade: { value: 1 } },
    });
    const glowGeometry = new SphereGeometry(1.16, 96, 72);
    const glow = new Mesh(glowGeometry, this.glowMaterial);
    glow.renderOrder = 0.5;
    this.scene.add(glow);
    this.disposables.push(glowGeometry, this.glowMaterial);

    // No starfield: the page draws a soft sky behind the transparent canvas, and the Earth stays the only subject.
    this.scene.add(this.earth);

    // Overlay layers (empty until revealed).
    const makeLayer = (name: LayerName): Layer => {
      const group = new Group();
      group.visible = false;
      this.earth.add(group);
      return { name, group, features: [], progress: 0, target: 0, elapsed: 1e9, startProgress: 0, stagger: new Map(), dim: 1, dimTarget: 1 };
    };
    this.layers = { districts: makeLayer("districts"), blocks: makeLayer("blocks") };

    // Highlights: fat lines, one each for hover, keyboard focus and the selection.
    const makeHighlight = (colour: string, width: number, order: number) => {
      const material = new LineMaterial({ color: new Color(colour).getHex(), linewidth: width, transparent: true, depthWrite: false, worldUnits: false });
      const initial = new LineSegmentsGeometry();
      const line = new LineSegments2(initial, material);
      this.disposables.push(initial);
      line.visible = false;
      line.renderOrder = order;
      this.earth.add(line);
      this.disposables.push(material);
      return line;
    };
    this.highlights = {
      hover: makeHighlight(HOVER_COLOUR, 2.5, 6),
      focus: makeHighlight(HOVER_COLOUR, 3.5, 6.1),
      selected: makeHighlight(SELECTED_COLOUR, 2.5, 6.2),
    };

    // Events and observers.
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointerup", this.handlePointerUp);
    canvas.addEventListener("pointercancel", this.handlePointerCancel);
    canvas.addEventListener("pointerleave", this.handlePointerLeave);
    canvas.addEventListener("webglcontextlost", this.handleContextLost);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.intersection = new IntersectionObserver((entries) => {
      this.onScreen = entries.some((e) => e.isIntersecting);
      if (this.onScreen) this.dirty = true;
    });
    this.intersection.observe(host);

    this.camera.onArrive = (kind) => this.events.onArrive(kind);
    this.resize();
    this.camera.pose = { ...this.camera.pose, dist: this.homePose().dist };
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  /**
   * Loads the textures, then builds the renderer. It needs no outline data: the globe turns and flies on its own, and
   * the outlines arrive later through `setOverlay`. Rejects with a readable message if a texture or WebGL fails, and
   * by then every texture that did load and the WebGL context are released, so "Try again" starts from nothing.
   */
  static async create(host: HTMLElement, events: RendererEvents, options: RendererOptions, onProgress?: (fraction: number) => void): Promise<GlobeRenderer> {
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      throw new Error("WebGL is not available in this browser.");
    }
    // Transparent, so the sky gradient behind the canvas (GlobeExperience) is the background.
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = SRGBColorSpace;

    const nav = navigator as Navigator & { deviceMemory?: number };
    const lowMemory = (nav.deviceMemory ?? 8) <= 2;
    const use8k = renderer.capabilities.maxTextureSize >= 8192 && !lowMemory;
    const manager = new LoadingManager();
    let finished = 0;
    const total = 3;
    const track = <T,>(promise: Promise<T>) =>
      promise.then((value) => {
        finished += 1;
        onProgress?.(finished / total);
        return value;
      });
    // Settled, not Promise.all: when one texture fails the others are still arriving, and each one that does must be disposed.
    const settled = await Promise.allSettled([
      track(loadTexture(manager, use8k ? "/globe/earth-day-8k.jpg" : "/globe/earth-day-4k.jpg", SRGBColorSpace)),
      track(loadTexture(manager, "/globe/earth-ocean-mask.png", NoColorSpace)),
      track(loadTexture(manager, "/globe/earth-clouds.jpg", NoColorSpace)),
    ]);
    const loaded = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
    const failure = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
    if (failure) {
      for (const texture of loaded) texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      throw failure.reason instanceof Error ? failure.reason : new Error("A globe texture could not be loaded.");
    }
    const [day, ocean, clouds] = loaded;
    try {
      const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      for (const texture of loaded) texture.anisotropy = anisotropy;
      return new GlobeRenderer(host, renderer, events, options, { day, ocean, clouds }, use8k ? "8192x4096" : "4096x2048");
    } catch (error) {
      for (const texture of loaded) texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      throw error;
    }
  }

  // ------------------------------------------------------------------ view --

  private homePose(): Pose {
    return { lng: this.camera.pose.lng, lat: IDLE_POSE_LAT, dist: homeDistance(FOV, this.width / Math.max(this.height, 1), HOME_FILL) };
  }

  get aspect(): number {
    return this.width / Math.max(this.height, 1);
  }

  /** The pose that frames a longitude / latitude box. */
  poseForBox(box: BBox, fill = 0.6): Pose {
    const centre = boxCentre(box);
    return { lng: centre.lng, lat: centre.lat, dist: distanceForBox(box, FOV, this.aspect, fill) };
  }

  flyTo(pose: Pose): void {
    this.camera.flyTo(pose, "select");
    this.dirty = true;
  }

  flyHome(): void {
    this.camera.flyTo(this.homePose(), "home");
    this.dirty = true;
  }

  /** Moves the camera closer (factor below 1) or further (above 1) along the line it is on, within the camera's limits. */
  zoomBy(factor: number): void {
    const pose = this.camera.pose;
    this.flyTo({ lng: pose.lng, lat: pose.lat, dist: clamp(pose.dist * factor, MIN_DIST, MAX_DIST) });
  }

  setReducedMotion(value: boolean): void {
    this.camera.setReducedMotion(value);
    this.dirty = true;
  }

  private resize(): void {
    if (this.disposed) return;
    const rect = this.host.getBoundingClientRect();
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    const nav = navigator as Navigator & { deviceMemory?: number };
    const lowEnd = (navigator.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
    const cap = lowEnd ? 1.25 : 2;
    if (this.pixelRatio === 1 && this.info.pixelRatio === 1 && this.frameCount === 0) this.pixelRatio = Math.min(window.devicePixelRatio || 1, cap);
    this.pixelRatio = Math.min(this.pixelRatio, window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.info.pixelRatio = this.pixelRatio;
    this.view.aspect = this.width / this.height;
    this.view.updateProjectionMatrix();
    for (const line of Object.values(this.highlights)) (line.material as LineMaterial).resolution.set(this.width, this.height);
    if (this.camera.phase === "idle" && this.camera.pose.dist > 2) this.camera.pose = { ...this.camera.pose, dist: this.homePose().dist };
    this.dirty = true;
  }

  // --------------------------------------------------------------- marker --

  /**
   * The one place on the whole globe that can be chosen before any outline exists: a small ring and dot at the
   * validated West Bengal target. It is shown only while the whole globe is in view.
   */
  setMarker(target: { ref: FeatureRef; lng: number; lat: number; name: string } | null): void {
    if (this.marker) {
      this.earth.remove(this.marker.group);
      this.marker.label.remove();
      this.marker = null;
    }
    if (!target) {
      this.dirty = true;
      return;
    }
    const group = new Group();
    const dotGeometry = new CircleGeometry(0.0085, 28);
    const ringGeometry = new RingGeometry(0.0165, 0.0198, 48);
    const dotMaterial = new MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false });
    const ringMaterial = new MeshBasicMaterial({ color: new Color(HOVER_COLOUR), transparent: true, depthWrite: false, side: DoubleSide });
    const dot = new Mesh(dotGeometry, dotMaterial);
    const ring = new Mesh(ringGeometry, ringMaterial);
    dot.renderOrder = ring.renderOrder = 6.5;
    group.add(dot, ring);
    const normal = new Vector3(...lngLatToVector(target.lng, target.lat));
    group.position.copy(normal).multiplyScalar(1.006);
    group.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), normal);
    this.earth.add(group);
    this.disposables.push(dotGeometry, ringGeometry, dotMaterial, ringMaterial);
    const label = document.createElement("span");
    label.className = "absolute left-0 top-0 whitespace-nowrap rounded-md border border-line bg-white/95 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-ink opacity-0 shadow-sm transition-opacity duration-300";
    label.textContent = target.name;
    this.labelLayer.appendChild(label);
    this.marker = { group, ring, ref: target.ref, lng: target.lng, lat: target.lat, label };
    this.dirty = true;
  }

  /** Whether the marker can be seen and picked. */
  setMarkerEnabled(enabled: boolean): void {
    this.markerOn = enabled;
    this.dirty = true;
  }

  // ------------------------------------------------------------- overlays --

  private buildFeature(ref: FeatureRef, item: OverlayDistrict | OverlayBlock, layer: LayerName): FeatureObject | null {
    const cached = this.featureById.get(`${ref.kind}:${ref.id}`);
    if (cached) return cached;
    if (!item.geometry) return null;
    const polygons = decodeGeometry(item.geometry);
    if (polygons.length === 0) return null;
    const style = (ref.kind === "district" ? DISTRICT_STYLE : BLOCK_STYLE)[item.state];
    const fillRadius = layer === "districts" ? R_DISTRICT_FILL : R_BLOCK_FILL;
    const edgeRadius = layer === "districts" ? R_DISTRICT_EDGE : R_BLOCK_EDGE;

    const positions: number[] = [];
    const indices: number[] = [];
    for (const polygon of polygons) {
      const contour = polygon.outer.map(([lng, lat]) => new Vector2(lng, lat));
      const holes = polygon.holes.map((hole) => hole.map(([lng, lat]) => new Vector2(lng, lat)));
      const faces = ShapeUtils.triangulateShape(contour, holes);
      const vertices = [...contour, ...holes.flat()];
      const base = positions.length / 3;
      for (const v of vertices) positions.push(...lngLatToVector(v.x, v.y, fillRadius));
      for (const face of faces) indices.push(base + face[0], base + face[1], base + face[2]);
    }
    const fillGeometry = new BufferGeometry();
    fillGeometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    fillGeometry.setIndex(indices);
    const fillMaterial = new MeshBasicMaterial({ color: style.fill, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const fill = new Mesh(fillGeometry, fillMaterial);
    fill.renderOrder = layer === "districts" ? 2 : 4;

    const edgePositions: number[] = [];
    const rings = polygons.flatMap((p) => [p.outer, ...p.holes]);
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        edgePositions.push(...lngLatToVector(a[0], a[1], edgeRadius), ...lngLatToVector(b[0], b[1], edgeRadius));
      }
    }
    const edgeGeometry = new BufferGeometry();
    edgeGeometry.setAttribute("position", new Float32BufferAttribute(edgePositions, 3));
    edgeGeometry.setDrawRange(0, 0);
    const edgeMaterial = new LineBasicMaterial({ color: style.edge, transparent: true, opacity: 0, depthWrite: false });
    const edges = new LineSegments(edgeGeometry, edgeMaterial);
    edges.renderOrder = layer === "districts" ? 3 : 5;

    this.disposables.push(fillGeometry, fillMaterial, edgeGeometry, edgeMaterial);
    const feature: FeatureObject = {
      ref,
      name: item.name,
      state: item.state,
      style,
      polygons,
      bbox: item.geometry.bbox,
      anchor: item.geometry.anchor,
      radius: edgeRadius,
      fill,
      fillMaterial,
      edges,
      edgeMaterial,
      edgeVertexCount: edgePositions.length / 3,
      highlightGeometry: null,
      colourTarget: new Color(style.fill),
      opacityTarget: style.fillOpacity,
      opacityNow: style.fillOpacity,
      edgeScaleTarget: 1,
      edgeScaleNow: 1,
      muted: false,
    };
    this.featureById.set(`${ref.kind}:${ref.id}`, feature);
    // A feature built while a segment is active starts in its segment paint, without easing in from the default.
    this.applyPaint(feature, true);
    return feature;
  }

  /** Points a feature at its segment paint (or back at its style). `snap` skips the easing. */
  private applyPaint(feature: FeatureObject, snap = false): void {
    const paint = this.paint?.get(`${feature.ref.kind}:${feature.ref.id}`);
    feature.colourTarget.set(paint?.fill ?? feature.style.fill);
    feature.opacityTarget = paint?.fillOpacity ?? feature.style.fillOpacity;
    feature.edgeScaleTarget = paint?.edgeScale ?? 1;
    feature.muted = paint?.muted ?? false;
    if (snap || this.reducedMotionNow()) {
      feature.fillMaterial.color.copy(feature.colourTarget);
      feature.opacityNow = feature.opacityTarget;
      feature.edgeScaleNow = feature.edgeScaleTarget;
    }
  }

  /**
   * Repaints the outlines for a segment: colours, fades the ones outside it and hides their labels. The change eases
   * in over a fraction of a second; null returns every outline to its provisional-link colour.
   */
  setPaint(paint: ReadonlyMap<string, FeaturePaint> | null): void {
    this.paint = paint;
    for (const feature of this.featureById.values()) this.applyPaint(feature);
    this.dirty = true;
  }

  private fillLayer(layer: Layer, items: Array<{ ref: FeatureRef; item: OverlayDistrict | OverlayBlock }>): void {
    for (const f of layer.features) {
      layer.group.remove(f.fill, f.edges);
    }
    layer.features = [];
    layer.stagger.clear();
    const built = items.map(({ ref, item }) => this.buildFeature(ref, item, layer.name)).filter((f): f is FeatureObject => f !== null);
    // Outlines draw one after another from west to east, over the first 55% of the reveal.
    const ordered = [...built].sort((a, b) => a.bbox[0] - b.bbox[0]);
    ordered.forEach((feature, index) => layer.stagger.set(feature.ref.id, ordered.length > 1 ? (index / (ordered.length - 1)) * 0.55 : 0));
    for (const feature of built) layer.group.add(feature.fill, feature.edges);
    layer.features = built;
  }

  /** Whether validated outlines have been handed over, so there is something to reveal. */
  get hasOutlines(): boolean {
    return this.overlay !== null;
  }

  /**
   * Hands over (or withdraws, with null) the validated outlines. Nothing is drawn by this call: the outlines appear only
   * when `showDistricts` / `showBlocks` are called, which the page does once the flight has arrived. Replacing an
   * overlay first hides and releases everything built from the old one.
   */
  setOverlay(overlay: GlobeOverlay | null): void {
    if (overlay === this.overlay) return;
    for (const layer of Object.values(this.layers)) {
      for (const f of layer.features) layer.group.remove(f.fill, f.edges);
      layer.features = [];
      layer.stagger.clear();
      layer.group.visible = false;
      layer.progress = 0;
      layer.target = 0;
      layer.elapsed = 1e9;
      layer.dimTarget = 1;
    }
    for (const feature of this.featureById.values()) {
      feature.fillMaterial.dispose();
      feature.edgeMaterial.dispose();
      feature.fill.geometry.dispose();
      feature.edges.geometry.dispose();
      feature.highlightGeometry?.dispose();
    }
    this.featureById.clear();
    this.pinSpots.clear();
    this.blocksDistrictId = null;
    this.overlay = overlay;
    this.updateLabels();
    this.applyHighlights();
  }

  /** Reveals (or hides) the district outlines. A no-op until `setOverlay` has been given validated outlines. */
  showDistricts(visible: boolean): void {
    const overlay = this.overlay;
    if (!overlay) return;
    const layer = this.layers.districts;
    if (visible && layer.features.length === 0) {
      this.fillLayer(layer, overlay.districts.map((d) => ({ ref: { kind: "district", id: d.id } as FeatureRef, item: d })));
    }
    this.startReveal(layer, visible ? 1 : 0);
    this.updateLabels();
  }

  /** Reveals the block outlines of one district, or hides them with `null`. A no-op until there are outlines. */
  showBlocks(districtId: string | null): void {
    const overlay = this.overlay;
    if (!overlay) return;
    const layer = this.layers.blocks;
    if (districtId === this.blocksDistrictId && districtId !== null && layer.target === 1) return;
    this.blocksDistrictId = districtId;
    if (districtId === null) {
      this.startReveal(layer, 0);
      this.layers.districts.dimTarget = 1;
    } else {
      this.fillLayer(
        layer,
        overlay.blocks.filter((b) => b.districtId === districtId).map((b) => ({ ref: { kind: "block", id: b.id } as FeatureRef, item: b })),
      );
      layer.progress = 0;
      this.startReveal(layer, 1);
      // Context districts step back far enough that the satellite imagery stays readable around the opened district.
      this.layers.districts.dimTarget = 0.18;
    }
    this.updateLabels();
  }

  private startReveal(layer: Layer, target: 0 | 1): void {
    layer.group.visible = true;
    layer.startProgress = layer.progress;
    layer.target = target;
    layer.elapsed = 0;
    if (this.reducedMotionNow()) {
      layer.progress = target;
      layer.elapsed = 1e9;
      if (target === 0) this.releaseLayer(layer);
    }
    this.dirty = true;
  }

  /** After a layer has faded out: hide it, and drop a block layer's features so memory follows what is shown. */
  private releaseLayer(layer: Layer): void {
    layer.group.visible = false;
    if (layer.name === "blocks") {
      for (const f of layer.features) layer.group.remove(f.fill, f.edges);
      layer.features = [];
    }
  }

  private reducedMotionNow(): boolean {
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  setSelected(ref: FeatureRef | null): void {
    this.selected = ref;
    this.applyHighlights();
  }

  setFocus(ref: FeatureRef | null): void {
    this.focused = ref;
    this.applyHighlights();
  }

  /**
   * Headcount pins: one per place, drawn over the globe and kept on their place as it turns. Each person is an icon
   * whose name and role pop up on hover, keyboard focus or tap. Empty array or null removes them.
   */
  setPins(pins: readonly Pin[] | null): void {
    for (const { element } of this.pins) element.remove();
    this.pins = [];
    for (const pin of pins ?? []) {
      if (pin.kind === "person" && pin.people?.[0]) {
        const person = pin.people[0];
        const element = document.createElement("div");
        element.className = "pointer-events-none absolute left-0 top-0 opacity-0 transition-opacity duration-200";
        element.dataset.pin = pin.key;
        element.dataset.person = person.name;
        element.setAttribute("role", "note");
        element.setAttribute("aria-label", `${person.name}, ${person.role}`);
        const inner = document.createElement("div");
        inner.className = "globe-pin-pop flex flex-col items-center";
        inner.style.animationDelay = `${pin.delay ?? 0}ms`;
        const label = document.createElement("div");
        label.className = "whitespace-nowrap rounded-lg bg-white px-2 py-1 text-center shadow-float ring-2";
        label.style.setProperty("--tw-ring-color", person.colour);
        const name = document.createElement("p");
        name.className = "text-[12px] font-bold leading-4 text-ink";
        name.textContent = person.name;
        const role = document.createElement("p");
        role.className = "text-[10px] leading-3 text-ink-muted";
        role.textContent = person.role;
        label.append(name, role);
        const marker = document.createElement("span");
        marker.className = "block leading-none";
        const glyph =
          pin.icon === "shop"
            ? `<path d="M6.6 10h10.8l-1-3.4H7.6z" fill="#fff"/><path d="M7.6 10.8h8.8v5.6H7.6z" fill="#fff"/><path d="M10.6 12.8h2.8v3.6h-2.8z" fill="${person.colour}"/>`
            : `<circle cx="12" cy="9" r="3" fill="#fff"/><path d="M6.5 17c.8-2.6 2.9-3.9 5.5-3.9s4.7 1.3 5.5 3.9z" fill="#fff"/>`;
        marker.innerHTML = `<svg viewBox="0 0 24 32" width="24" height="32" aria-hidden="true"><path d="M12 31s10-11.2 10-19A10 10 0 0 0 2 12c0 7.8 10 19 10 19z" fill="${person.colour}" stroke="#fff" stroke-width="2"/>${glyph}</svg>`;
        inner.append(label, marker);
        element.append(inner);
        this.pinLayer.appendChild(element);
        this.pins.push({ pin, element, lng: pin.lng, lat: pin.lat, placed: pin.within === undefined, card: label });
        continue;
      }
      // A small card that pops up under the place: each person's name, with a dot in their role's colour. It never takes
      // the pointer, so hovering the place under it keeps working.
      const element = document.createElement("div");
      element.className = "pointer-events-none absolute left-0 top-0 min-w-36 max-w-60 rounded-xl bg-white/95 px-2.5 py-2 opacity-0 shadow-float ring-2 transition-opacity duration-200";
      element.style.setProperty("--tw-ring-color", pin.colour);
      element.dataset.pin = pin.key;
      element.dataset.count = String(pin.count);
      element.setAttribute("role", "note");
      element.setAttribute("aria-label", pin.title);
      const head = document.createElement("p");
      head.className = "mb-1 text-[11px] font-semibold leading-4 text-ink-muted";
      head.textContent = pin.title;
      element.append(head);
      const list = document.createElement("ul");
      list.className = "space-y-1";
      for (const person of pin.people ?? []) {
        const item = document.createElement("li");
        item.className = "flex items-start gap-1.5";
        item.dataset.person = person.name;
        const dot = document.createElement("span");
        dot.className = "mt-1 size-2.5 shrink-0 rounded-full";
        dot.style.backgroundColor = person.colour;
        const text = document.createElement("span");
        text.className = "min-w-0 text-[12px] font-semibold leading-4 text-ink";
        text.append(person.name);
        const role = document.createElement("span");
        role.className = "block text-[10px] font-normal leading-3 text-ink-muted";
        role.textContent = person.role;
        text.append(role);
        item.append(dot, text);
        list.append(item);
      }
      element.append(list);
      this.pinLayer.appendChild(element);
      this.pins.push({ pin, element, lng: pin.lng, lat: pin.lat, placed: true });
    }
    this.placePins();
    this.dirty = true;
  }

  /**
   * Stands each block's person pins inside that block's own outline, so no pin lands in a neighbouring block. A block
   * whose outline is not drawn yet keeps its pins' given points and is tried again on the next frame.
   */
  private placePins(): void {
    const groups = new Map<string, Array<(typeof this.pins)[number]>>();
    for (const entry of this.pins) {
      if (entry.placed || entry.pin.within === undefined) continue;
      const group = groups.get(entry.pin.within) ?? [];
      group.push(entry);
      groups.set(entry.pin.within, group);
    }
    for (const [blockId, group] of groups) {
      const feature = this.featureById.get(`block:${blockId}`);
      if (!feature) continue;
      const key = `${blockId}:${group.length}`;
      let spots = this.pinSpots.get(key);
      if (!spots) {
        spots = spreadInside(feature.polygons, feature.bbox, group.length, feature.anchor);
        this.pinSpots.set(key, spots);
      }
      group.forEach((entry, i) => {
        [entry.lng, entry.lat] = spots[i];
        entry.placed = true;
      });
    }
  }

  private updatePinPositions(): void {
    if (this.pins.length === 0) return;
    if (this.pins.some((entry) => !entry.placed)) this.placePins();
    this.earth.getWorldQuaternion(this.tmpQuat);
    const camera = this.view.position;
    type Box = [number, number, number, number];
    const hit = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
    // Pass 1: every pin on its point. A person pin's marker (24 x 32) always shows, so every marker is taken space
    // before any name card is placed: a card never lands under a pin, whichever was drawn first.
    const taken: Box[] = [];
    const cards: Array<{ card: HTMLElement; sx: number; sy: number; marker: Box }> = [];
    for (const { pin, element, lng, lat, card } of this.pins) {
      const [x, y, z] = lngLatToVector(lng, lat, R_ON_MAP);
      this.tmp.set(x, y, z).applyQuaternion(this.tmpQuat);
      const facing = this.tmp.clone().normalize().dot(camera.clone().sub(this.tmp).normalize());
      this.tmp.project(this.view);
      const sx = (this.tmp.x * 0.5 + 0.5) * this.width;
      const sy = (-this.tmp.y * 0.5 + 0.5) * this.height;
      const visible = facing > 0.3 && sx > 8 && sx < this.width - 8 && sy > 8 && sy < this.height - 8 && this.camera.phase !== "flying";
      // A person pin stands on its point (the marker's tip); a card hangs just below the place's name label.
      element.style.transform =
        pin.kind === "person" ? `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)` : `translate(${sx.toFixed(1)}px, ${(sy + 12).toFixed(1)}px) translate(-50%, 0)`;
      element.style.opacity = visible ? "1" : "0";
      element.style.visibility = visible ? "visible" : "hidden";
      if (card && visible) {
        const marker: Box = [sx - 12, sy - 32, sx + 12, sy];
        taken.push(marker);
        cards.push({ card, sx, sy, marker });
      }
    }
    // Pass 2: each name card (in pin order: managers first) above its marker, or else below, right or left of it: the
    // first spot inside the view that touches no marker and no card already placed. Only with no room anywhere is it
    // hidden (the panel still lists everyone).
    for (const { card, sx, sy, marker } of cards) {
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      const half = w / 2 + 4;
      // [dx, dy] moves the card from its place above the marker; the box is where it then sits on screen.
      const spots: Array<{ dx: number; dy: number; box: Box }> = [
        { dx: 0, dy: 0, box: [sx - half, sy - 32 - h - 4, sx + half, sy - 32] },
        { dx: 0, dy: h + 32 + 6, box: [sx - half, sy + 2, sx + half, sy + h + 6] },
        { dx: w / 2 + 16, dy: h / 2 + 16, box: [sx + 12, sy - 16 - h / 2 - 2, sx + w + 20, sy - 16 + h / 2 + 2] },
        { dx: -(w / 2 + 16), dy: h / 2 + 16, box: [sx - w - 20, sy - 16 - h / 2 - 2, sx - 12, sy - 16 + h / 2 + 2] },
      ];
      const inView = (b: Box) => b[0] >= 0 && b[1] >= 0 && b[2] <= this.width && b[3] <= this.height;
      // Its own marker is in `taken` too; a spot only ever borders it, and touching edges do not count as a hit.
      const spot = spots.find((sp) => inView(sp.box) && !taken.some((t) => t !== marker && hit(sp.box, t)));
      card.style.visibility = spot ? "" : "hidden";
      card.style.transform = spot && (spot.dx || spot.dy) ? `translate(${spot.dx.toFixed(1)}px, ${spot.dy.toFixed(1)}px)` : "";
      if (spot) taken.push(spot.box);
    }
  }

  /** Names shown next to the outlines of the layer in view. */
  setLabels(mode: "none" | "districts" | "blocks"): void {
    this.labelMode = mode;
    this.updateLabels();
  }

  private updateLabels(): void {
    for (const label of this.labels) label.element.remove();
    this.labels.length = 0;
    const layer = this.labelMode === "districts" ? this.layers.districts : this.labelMode === "blocks" ? this.layers.blocks : null;
    if (layer) {
      for (const feature of layer.features) {
        if (!feature.anchor) continue;
        const element = document.createElement("span");
        // Map lettering, not tags: dark text with a soft white glow, readable on every fill colour and on imagery.
        // District names are small capitals, spaced out; block names are plain and a little lighter.
        element.className =
          this.labelMode === "districts"
            ? "absolute left-0 top-0 whitespace-nowrap text-[10.5px] font-bold uppercase leading-none tracking-[0.06em] text-ink opacity-0 transition-[opacity,color] duration-200"
            : "absolute left-0 top-0 whitespace-nowrap text-[11.5px] font-semibold leading-none tracking-[0.01em] text-ink opacity-0 transition-[opacity,color] duration-200";
        element.style.textShadow = LABEL_HALO;
        element.textContent = feature.name;
        this.labelLayer.appendChild(element);
        this.labels.push({ element, feature, radius: Math.hypot(feature.bbox[2] - feature.bbox[0], feature.bbox[3] - feature.bbox[1]), size: null, outline: null });
      }
      // Larger areas claim label space first.
      this.labels.sort((a, b) => b.radius - a.radius);
    }
    this.dirty = true;
  }

  private highlightGeometryFor(feature: FeatureObject): LineSegmentsGeometry {
    if (!feature.highlightGeometry) {
      const positions: number[] = [];
      for (const polygon of feature.polygons) {
        for (const ring of [polygon.outer, ...polygon.holes]) {
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i];
            const b = ring[(i + 1) % ring.length];
            positions.push(...lngLatToVector(a[0], a[1], R_HIGHLIGHT), ...lngLatToVector(b[0], b[1], R_HIGHLIGHT));
          }
        }
      }
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(positions);
      feature.highlightGeometry = geometry;
      this.disposables.push(geometry);
    }
    return feature.highlightGeometry;
  }

  private featureFor(ref: FeatureRef | null): FeatureObject | null {
    if (!ref) return null;
    const feature = this.featureById.get(`${ref.kind}:${ref.id}`) ?? null;
    if (!feature) return null;
    const layer = ref.kind === "district" ? this.layers.districts : this.layers.blocks;
    return layer.features.includes(feature) && layer.progress > 0.02 ? feature : null;
  }

  private applyHighlights(): void {
    const set = (line: LineSegments2, ref: FeatureRef | null) => {
      const feature = this.featureFor(ref);
      line.visible = feature !== null;
      if (feature) line.geometry = this.highlightGeometryFor(feature);
    };
    set(this.highlights.hover, this.hovered && !sameRef(this.hovered, this.selected) ? this.hovered : null);
    set(this.highlights.focus, this.focused && !sameRef(this.focused, this.selected) ? this.focused : null);
    set(this.highlights.selected, this.selected);
    this.dirty = true;
  }

  // -------------------------------------------------------------- picking --

  /** Longitude / latitude under a pointer, or null off the globe. */
  private lngLatAt(clientX: number, clientY: number): { lng: number; lat: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new Vector2(x, y), this.view);
    const hit = this.raycaster.ray.intersectSphere(this.sphere, new Vector3());
    if (!hit) return null;
    const local = hit.applyQuaternion(this.earth.quaternion.clone().invert());
    return vectorToLngLat(local.x, local.y, local.z);
  }

  private pick(clientX: number, clientY: number): FeatureRef | null {
    const at = this.lngLatAt(clientX, clientY);
    if (!at) return null;
    if (this.marker && this.markerOn && this.camera.phase !== "flying") {
      const reach = Math.max(2, Math.min(6, this.camera.pose.dist * 0.7));
      if (angularDistance(at.lng, at.lat, this.marker.lng, this.marker.lat) < reach) return this.marker.ref;
    }
    const order: Layer[] = [this.layers.blocks, this.layers.districts];
    for (const layer of order) {
      if (layer.progress < 0.6 || layer.target === 0) continue;
      for (const feature of layer.features) {
        if (inBox(at.lng, at.lat, feature.bbox) && pointInPolygons(at.lng, at.lat, feature.polygons)) return feature.ref;
      }
    }
    return null;
  }

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.drag && this.drag.id === event.pointerId) {
      const dx = event.clientX - this.drag.x;
      const dy = event.clientY - this.drag.y;
      if (!this.drag.moved && Math.hypot(dx, dy) < 5) return;
      this.drag.moved = true;
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
      // Degrees per pixel scales with how much of the sky the globe covers at the current distance.
      const perPixel = (FOV / this.height) * 0.55 * Math.max(0.6, this.camera.pose.dist / 4);
      this.camera.nudge(-dx * perPixel * 1.5, dy * perPixel * 1.5);
      this.dirty = true;
      return;
    }
    const ref = this.pick(event.clientX, event.clientY);
    if (!sameRef(ref, this.hovered)) {
      this.hovered = ref;
      this.renderer.domElement.style.cursor = ref ? "pointer" : this.camera.phase === "idle" ? "grab" : "default";
      this.applyHighlights();
      this.events.onHover(ref);
    }
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    this.renderer.domElement.setPointerCapture?.(event.pointerId);
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    this.drag = null;
    this.renderer.domElement.releasePointerCapture?.(event.pointerId);
    if (!drag || drag.moved) return;
    this.events.onPick(this.pick(event.clientX, event.clientY));
  };

  private readonly handlePointerCancel = (): void => {
    this.drag = null;
  };

  private readonly handlePointerLeave = (): void => {
    if (this.hovered) {
      this.hovered = null;
      this.applyHighlights();
      this.events.onHover(null);
    }
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.events.onContextLost();
  };

  // ----------------------------------------------------------- frame loop --

  private readonly tick = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    if (!this.onScreen || document.hidden) return;

    this.camera.update(dt);
    const animating = this.advanceLayers(dt);
    if (this.camera.phase !== this.reportedPhase) {
      this.reportedPhase = this.camera.phase;
      this.events.onPhase(this.camera.phase);
      this.renderer.domElement.style.cursor = this.camera.phase === "idle" ? "grab" : "default";
    }
    const needsFrame = this.dirty || this.camera.moving || animating;
    if (!needsFrame) return;
    this.dirty = false;

    const started = performance.now();
    this.applyPose(dt);
    this.renderer.render(this.scene, this.view);
    this.frameCount += 1;
    this.info.frames = this.frameCount;
    this.watchFrameTime(performance.now() - started, dt);

    if (now - this.frameInfoAt > 120) {
      this.frameInfoAt = now;
      this.info.lng = this.camera.pose.lng;
      this.info.lat = this.camera.pose.lat;
      this.info.dist = this.camera.pose.dist;
      this.info.phase = this.camera.phase;
      this.host.dataset.view = `${this.info.lng.toFixed(2)},${this.info.lat.toFixed(2)},${this.info.dist.toFixed(3)}`;
    }
  };

  /** Lowers the pixel ratio once, if frames keep taking too long on this device. */
  private watchFrameTime(renderMs: number, dt: number): void {
    if (this.camera.phase !== "idle" || this.pixelRatio <= 1) return;
    this.slowFrames = renderMs > 14 || dt > 0.034 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    if (this.slowFrames > 90) {
      this.slowFrames = 0;
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.25);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setSize(this.width, this.height, false);
      this.info.pixelRatio = this.pixelRatio;
    }
  }

  private applyPose(dt: number): void {
    const pose = this.camera.pose;
    const rotation = faceRotation(pose.lng, pose.lat);
    this.earth.rotation.set(rotation.x, rotation.y, 0, "XYZ");
    this.earth.updateMatrixWorld(true);
    this.view.position.set(0, 0, pose.dist);
    this.view.lookAt(0, 0, 0);
    this.view.updateMatrixWorld(true);
    // The cloud shell drifts a little only while the globe is idle; a held view stays perfectly still.
    if (this.camera.phase === "idle" && !this.reducedMotionNow()) this.clouds.rotation.y += dt * 0.0035;
    // Clouds clear as the camera comes down, and while outlines are shown at all: a wide view (all India) is far enough
    // out that they would otherwise sit over the map.
    this.cloudMaterial.uniforms.uOpacity.value = 0.5 * (1 - smootherstep((2.4 - pose.dist) / 1.0)) * (1 - this.layers.districts.progress);
    this.clouds.visible = this.cloudMaterial.uniforms.uOpacity.value > 0.01;
    this.glowMaterial.uniforms.uFade.value = smootherstep((pose.dist - 1.17) / 0.2);
    this.clock += dt;
    if (this.marker) {
      const visible = this.markerOn && pose.dist > 2.4;
      this.marker.group.visible = visible;
      const pulse = this.camera.phase === "idle" && !this.reducedMotionNow() ? 1 + 0.3 * Math.sin(this.clock * 2.4) : 1;
      this.marker.ring.scale.setScalar(pulse);
    }
    this.updateLabelPositions();
  }

  private advanceLayers(dt: number): boolean {
    let active = false;
    for (const layer of Object.values(this.layers)) {
      if (layer.dim !== layer.dimTarget) {
        const delta = layer.dimTarget - layer.dim;
        layer.dim = Math.abs(delta) < 0.01 ? layer.dimTarget : layer.dim + delta * Math.min(1, dt * 5);
        active = true;
      }
      if (this.easePaint(layer, dt)) active = true;
      if (layer.progress !== layer.target || layer.elapsed < 1e8) {
        const duration = layer.target === 1 ? REVEAL_SECONDS : HIDE_SECONDS;
        layer.elapsed += dt;
        const t = Math.min(1, layer.elapsed / duration);
        layer.progress = layer.startProgress + (layer.target - layer.startProgress) * smootherstep(t);
        if (t >= 1) {
          layer.progress = layer.target;
          layer.elapsed = 1e9;
          if (layer.target === 0) this.releaseLayer(layer);
        }
        active = true;
      }
      this.paintLayer(layer);
    }
    if (active) this.applyHighlights();
    return active;
  }

  /** Eases each feature towards its segment paint. True while anything is still moving. */
  private easePaint(layer: Layer, dt: number): boolean {
    let moving = false;
    const k = Math.min(1, dt * 7);
    for (const f of layer.features) {
      const colour = f.fillMaterial.color;
      const target = f.colourTarget;
      if (Math.abs(colour.r - target.r) + Math.abs(colour.g - target.g) + Math.abs(colour.b - target.b) > 0.004) {
        colour.lerp(target, k);
        moving = true;
      } else if (!colour.equals(target)) colour.copy(target);
      if (Math.abs(f.opacityNow - f.opacityTarget) > 0.003) {
        f.opacityNow += (f.opacityTarget - f.opacityNow) * k;
        moving = true;
      } else f.opacityNow = f.opacityTarget;
      if (Math.abs(f.edgeScaleNow - f.edgeScaleTarget) > 0.003) {
        f.edgeScaleNow += (f.edgeScaleTarget - f.edgeScaleNow) * k;
        moving = true;
      } else f.edgeScaleNow = f.edgeScaleTarget;
    }
    return moving;
  }

  private paintLayer(layer: Layer): void {
    for (const feature of layer.features) {
      // Per-feature progress with its stagger: it starts later in the reveal and finishes by the end.
      const delay = layer.stagger.get(feature.ref.id) ?? 0;
      const local = layer.target === 1 ? smootherstep((layer.progress - delay) / (1 - delay + 1e-6)) : layer.progress;
      const isSelected = sameRef(feature.ref, this.selected);
      const dim = layer.name === "districts" ? layer.dim : 1;
      const emphasis = isSelected ? 1.25 : sameRef(feature.ref, this.hovered) ? 1.18 : 1;
      feature.fillMaterial.opacity = Math.min(0.95, feature.opacityNow * local * dim * emphasis);
      feature.edgeMaterial.opacity = Math.min(1, 0.85 * local * feature.edgeScaleNow * (layer.name === "districts" && dim < 1 ? 0.75 : 1));
      // Edges draw along their length; fills fade in behind them.
      const edgeProgress = layer.target === 1 ? smootherstep((layer.progress - delay) / (0.6 * (1 - delay) + 1e-6)) : layer.progress;
      const segments = Math.floor((feature.edgeVertexCount / 2) * Math.min(1, edgeProgress));
      feature.edges.geometry.setDrawRange(0, segments * 2);
    }
  }

  private readonly tmp = new Vector3();
  private readonly tmpQuat = new Quaternion();

  private updateMarkerLabel(): void {
    const marker = this.marker;
    if (!marker) return;
    const [x, y, z] = lngLatToVector(marker.lng, marker.lat, 1.006);
    this.earth.getWorldQuaternion(this.tmpQuat);
    this.tmp.set(x, y, z).applyQuaternion(this.tmpQuat);
    const facing = this.tmp.clone().normalize().dot(this.view.position.clone().sub(this.tmp).normalize());
    this.tmp.project(this.view);
    const sx = (this.tmp.x * 0.5 + 0.5) * this.width;
    const sy = (-this.tmp.y * 0.5 + 0.5) * this.height;
    const visible = this.markerOn && this.camera.pose.dist > 2.4 && facing > 0.25;
    marker.label.style.transform = `translate(${(sx + 16).toFixed(1)}px, ${sy.toFixed(1)}px) translate(0, -50%)`;
    marker.label.style.opacity = visible ? "1" : "0";
  }

  private updateLabelPositions(): void {
    this.updateMarkerLabel();
    this.updatePinPositions();
    let leaders = "";
    let dots = "";
    if (this.labels.length > 0) [leaders, dots] = this.placeLabels();
    this.leaderHalo.setAttribute("d", leaders);
    this.leaderLine.setAttribute("d", leaders);
    this.leaderDots.setAttribute("d", dots);
  }

  /** Screen position of a point on the map, and how squarely it faces the camera (1 = straight on, below 0 = far side). */
  private projectToScreen(lng: number, lat: number): [number, number, number] {
    const [x, y, z] = lngLatToVector(lng, lat, R_ON_MAP);
    this.tmp.set(x, y, z).applyQuaternion(this.tmpQuat);
    // Facing the camera: the surface normal against the direction to the camera.
    const facing = this.tmp.clone().normalize().dot(this.view.position.clone().sub(this.tmp).normalize());
    this.tmp.project(this.view);
    return [(this.tmp.x * 0.5 + 0.5) * this.width, (-this.tmp.y * 0.5 + 0.5) * this.height, facing];
  }

  /** Lays out the names of the layer in view. Returns the leader lines and their end dots, as SVG path data. */
  private placeLabels(): [string, string] {
    const districts = this.labelMode === "districts";
    const layer = districts ? this.layers.districts : this.layers.blocks;
    const placed: Array<[number, number, number, number]> = [];
    // Without boxes, names need clear space around them to read as separate names.
    const [gapX, gapY] = districts ? [14, 6] : [8, 3];
    const clear = (cx: number, cy: number, width: number, height: number) =>
      placed.every(([px, py, pw, ph]) => Math.abs(px - cx) >= (pw + width) / 2 + gapX || Math.abs(py - cy) >= (ph + height) / 2 + gapY);
    const show = (label: LabelItem, x: number, y: number, visible: boolean) => {
      label.element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      label.element.style.opacity = visible ? "1" : "0";
      // A block faded by the filter keeps its name, in a quieter grey.
      label.element.style.color = label.feature.muted ? "rgba(255, 255, 255, 0.82)" : "";
      label.element.style.textShadow = label.feature.muted ? LABEL_MUTED_SHADOW : LABEL_HALO;
      label.element.style.fontWeight = label.feature.muted ? "500" : "";
    };
    const crowded: Array<{ label: LabelItem; sx: number; sy: number; width: number; height: number }> = [];
    this.earth.getWorldQuaternion(this.tmpQuat);
    for (const label of this.labels) {
      const anchor = label.feature.anchor;
      if (!anchor) continue;
      const [sx, sy, facing] = this.projectToScreen(anchor[0], anchor[1]);
      const inside = sx > 8 && sx < this.width - 8 && sy > 8 && sy < this.height - 8;
      let visible = facing > 0.3 && inside && layer.progress > 0.55;
      let labelY = sy;
      let labelX = sx;
      if (visible) {
        if (!label.size || label.size[0] === 0) label.size = [label.element.offsetWidth, label.element.offsetHeight];
        const [width, height] = label.size[0] ? label.size : [label.feature.name.length * 6.4 + 16, 18];
        if (districts) {
          // District names stay on their district: a name that would overlap a larger district's name moves a little
          // (up, down or sideways) at most; one that still has no room is called out beside the state (below).
          const nudge = width / 3;
          const offset = ([[0, 0], [0, -9], [0, 9], [-nudge, 0], [nudge, 0], [-nudge, -9], [nudge, 9]] as const).find(([dx, dy]) => clear(sx + dx, sy + dy, width, height));
          if (offset === undefined) {
            visible = false;
            crowded.push({ label, sx, sy, width, height });
          } else [labelX, labelY] = [sx + offset[0], sy + offset[1]];
        } else {
          // Every block name is always shown: one that would overlap is nudged to the nearest free line.
          const offset = [0, 17, -17, 34, -34, 51, -51].find((dy) => clear(sx, sy + dy, width, height)) ?? 0;
          labelY = sy + offset;
        }
        if (visible) placed.push([labelX, labelY, width, height]);
      }
      show(label, labelX, labelY, visible);
    }
    return crowded.length > 0 ? this.calloutLabels(crowded, placed, clear, show) : ["", ""];
  }

  /**
   * Every district name is shown: one with no room on its district is set just outside the state's outline, level with
   * its district where it can be, on the nearer side, joined to the district by a thin line ending in a dot.
   */
  private calloutLabels(
    crowded: Array<{ label: LabelItem; sx: number; sy: number; width: number; height: number }>,
    placed: Array<[number, number, number, number]>,
    clear: (cx: number, cy: number, width: number, height: number) => boolean,
    show: (label: LabelItem, x: number, y: number, visible: boolean) => void,
  ): [string, string] {
    // The state's edge on screen, from a thinned copy of every district's outline.
    const edge: Array<[number, number]> = [];
    for (const label of this.labels) {
      label.outline ??= thinOutline(label.feature.polygons, CALLOUT_OUTLINE_POINTS);
      for (const [lng, lat] of label.outline) {
        const [x, y, facing] = this.projectToScreen(lng, lat);
        if (facing > 0) edge.push([x, y]);
      }
    }
    if (edge.length === 0) return ["", ""];
    const extentAt = (y: number, half: number): [number, number] => {
      let min = Infinity;
      let max = -Infinity;
      for (const [px, py] of edge) {
        if (Math.abs(py - y) > half) continue;
        if (px < min) min = px;
        if (px > max) max = px;
      }
      if (min !== Infinity) return [min, max];
      for (const [px] of edge) {
        if (px < min) min = px;
        if (px > max) max = px;
      }
      return [min, max];
    };
    const margin = 14;
    let leaders = "";
    let dots = "";
    // Top to bottom, so names down each side keep their districts' order.
    for (const { label, sx, sy, width, height } of [...crowded].sort((a, b) => a.sy - b.sy)) {
      const [rowMin, rowMax] = extentAt(sy, height);
      const nearer = sx - rowMin <= rowMax - sx ? -1 : 1;
      const step = height + 6;
      let spot: [number, number, number] | null = null;
      search: for (const side of [nearer, -nearer]) {
        for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
          const y = sy + k * step;
          const [min, max] = extentAt(y, height / 2 + 8);
          const x = side < 0 ? min - margin - width / 2 : max + margin + width / 2;
          const onScreen = x - width / 2 > 4 && x + width / 2 < this.width - 4 && y - height / 2 > 4 && y + height / 2 < this.height - 4;
          if (onScreen && clear(x, y, width, height)) {
            spot = [x, y, side];
            break search;
          }
        }
      }
      if (!spot) continue;
      const [x, y, side] = spot;
      placed.push([x, y, width, height]);
      show(label, x, y, true);
      const endX = x - side * (width / 2 + 4);
      leaders += `M${sx.toFixed(1)} ${sy.toFixed(1)}L${endX.toFixed(1)} ${y.toFixed(1)}`;
      dots += `M${(sx - 2.2).toFixed(1)} ${sy.toFixed(1)}a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0`;
    }
    return [leaders, dots];
  }

  // -------------------------------------------------------------- teardown --

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.intersection.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointermove", this.handlePointerMove);
    canvas.removeEventListener("pointerdown", this.handlePointerDown);
    canvas.removeEventListener("pointerup", this.handlePointerUp);
    canvas.removeEventListener("pointercancel", this.handlePointerCancel);
    canvas.removeEventListener("pointerleave", this.handlePointerLeave);
    canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    for (const item of this.disposables) item.dispose();
    for (const texture of this.textures) texture.dispose();
    for (const feature of this.featureById.values()) feature.highlightGeometry?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    canvas.remove();
    this.marker?.label.remove();
    this.labelLayer.remove();
    this.pinLayer.remove();
  }
}

const sameRef = (a: FeatureRef | null, b: FeatureRef | null): boolean => (a === null && b === null) || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);
