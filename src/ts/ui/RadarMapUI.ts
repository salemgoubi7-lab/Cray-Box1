import { World } from '../world/World';
import {
	EXACT_OUTER_COAST_XZ,
	HARBOR_PIERS,
	HARBOR_WALL_VERTEX_COUNT,
	Vec2XZ,
} from '../maps/southeast_box/exactCoastline';
import {
	RADAR_COLORS,
	RadarMapData,
	RoadGraph,
	SOUTHEAST_MAP_BOUNDS,
	buildRoadGraph,
	clampPan,
	computeGpsRoute,
	computeRouteDistance,
	formatDistanceLabel,
	mapPxToWorld,
	worldToMapPx,
} from './RadarMapLogic';

const BASE_MAP_SIZE = 768; // ~2.2 MB decoded bitmap — crisp & well under 12 MB budget

/**
 * Lightweight GTA V-style Canvas 2D Minimap & Interactive Full Map for CRAY BOX:
 * - Zero second 3D camera, zero WebGL overhead (baked once onto an offscreen canvas)
 * - Rotating radar anchored at top-left below the FPS badge and above Export JSON button
 * - Sharp white player arrow, rotating North (N) marker, green health & blue turbo bars
 * - Full-screen interactive zoom/pan map with click/tap waypoint + glowing purple GPS line
 */
export class RadarMapUI {
	private world: World;
	private blueprint: RadarMapData;
	private roadGraph: RoadGraph;
	private baseCanvas: HTMLCanvasElement;

	// HUD minimap elements
	private miniRoot: HTMLDivElement | null = null;
	private miniCanvas: HTMLCanvasElement | null = null;
	private miniCtx: CanvasRenderingContext2D | null = null;
	private northEl: HTMLDivElement | null = null;
	private healthFill: HTMLDivElement | null = null;
	private turboFill: HTMLDivElement | null = null;

	// Full interactive map elements
	private fullOverlay: HTMLDivElement | null = null;
	private fullCanvas: HTMLCanvasElement | null = null;
	private fullCtx: CanvasRenderingContext2D | null = null;
	private distLabel: HTMLSpanElement | null = null;
	private clearBtn: HTMLButtonElement | null = null;
	private mapOpen: boolean = false;

	// Navigation & camera state for full map
	private zoom: number = 1.0;
	private panX: number = 0;
	private panY: number = 0;
	private waypoint: Vec2XZ | null = null;
	private gpsRoute: Vec2XZ[] = [];
	private lastRouteStart: Vec2XZ | null = null;
	private lastHeading: number = 0;

	// Drag / pinch gesture tracking
	private pointerDown: boolean = false;
	private pointerMoved: boolean = false;
	private downX: number = 0;
	private downY: number = 0;
	private lastX: number = 0;
	private lastY: number = 0;
	private activeTouches = new Map<number, { x: number; y: number }>();
	private lastPinchDist: number = 0;

	// Loop & listeners
	private rafId: number = 0;
	private lastDrawMs: number = 0;
	private disposed: boolean = false;
	private onKeyDownBound: (e: KeyboardEvent) => void;
	private onResizeBound: () => void;

	constructor(world: World, blueprint: RadarMapData) {
		this.world = world;
		this.blueprint = blueprint;
		this.roadGraph = buildRoadGraph(blueprint);
		this.baseCanvas = this.bakeBaseMapCanvas();

		this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
		this.onResizeBound = () => this.resizeFullCanvas();

		this.mountMinimap();
		this.mountFullMapModal();
		window.addEventListener('keydown', this.onKeyDownBound);
		window.addEventListener('resize', this.onResizeBound);

		(window as any).CRAYBOX_RADAR = {
			openMap: () => this.setMapOpen(true),
			closeMap: () => this.setMapOpen(false),
			setWaypoint: (x: number, z: number) => this.setWaypoint({ x, z }),
			clearWaypoint: () => this.clearWaypoint(),
			getState: () => ({
				open: this.mapOpen,
				zoom: this.zoom,
				waypoint: this.waypoint,
				routePoints: this.gpsRoute.length,
				routeDistance: computeRouteDistance(this.gpsRoute),
			}),
		};

		this.startLoop();
	}

	/* ------------------------------------------- 1. Bake Offscreen Base Map */
	private bakeBaseMapCanvas(): HTMLCanvasElement {
		const S = BASE_MAP_SIZE;
		const canvas = document.createElement('canvas');
		canvas.width = S;
		canvas.height = S;
		const ctx = canvas.getContext('2d')!;

		// Deep navy ocean background (#0b192c)
		ctx.fillStyle = RADAR_COLORS.ocean;
		ctx.fillRect(0, 0, S, S);

		// Island polygon path helper directly from EXACT_OUTER_COAST_XZ
		const traceIsland = () => {
			ctx.beginPath();
			EXACT_OUTER_COAST_XZ.forEach(([x, z], i) => {
				const m = worldToMapPx(x, z, S, SOUTHEAST_MAP_BOUNDS);
				if (i === 0) ctx.moveTo(m.px, m.py);
				else ctx.lineTo(m.px, m.py);
			});
			ctx.closePath();
		};

		// Subtle turquoise shallow-water coastal halo around the entire 3600x3600m island
		traceIsland();
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		ctx.strokeStyle = 'rgba(46, 202, 211, 0.28)';
		ctx.lineWidth = 22;
		ctx.stroke();

		// Smooth sandy beach rim (#e0c080) along all natural (non-harbor) perimeter edges
		const nCoast = EXACT_OUTER_COAST_XZ.length;
		ctx.beginPath();
		for (let i = HARBOR_WALL_VERTEX_COUNT - 1; i <= nCoast; i += 1) {
			const [x, z] = EXACT_OUTER_COAST_XZ[i % nCoast];
			const m = worldToMapPx(x, z, S, SOUTHEAST_MAP_BOUNDS);
			if (i === HARBOR_WALL_VERTEX_COUNT - 1) ctx.moveTo(m.px, m.py);
			else ctx.lineTo(m.px, m.py);
		}
		ctx.strokeStyle = '#e0c080';
		ctx.lineWidth = 10;
		ctx.stroke();

		// Crisp high-contrast island interior so the silhouette pops clearly against ocean
		traceIsland();
		ctx.fillStyle = '#2d4a3a';
		ctx.fill();

		// Crisp concrete U-shaped Southern Harbor seawall
		ctx.beginPath();
		for (let i = 0; i < HARBOR_WALL_VERTEX_COUNT; i += 1) {
			const [x, z] = EXACT_OUTER_COAST_XZ[i];
			const m = worldToMapPx(x, z, S, SOUTHEAST_MAP_BOUNDS);
			if (i === 0) ctx.moveTo(m.px, m.py);
			else ctx.lineTo(m.px, m.py);
		}
		ctx.strokeStyle = '#e2e8f0';
		ctx.lineWidth = 5;
		ctx.stroke();

		// 5 rectangular concrete piers extending into the U-shaped Southern Harbor
		const pxPerMeter = S / SOUTHEAST_MAP_BOUNDS.spanX;
		ctx.fillStyle = '#cbd5e1';
		ctx.strokeStyle = '#f8fafc';
		ctx.lineWidth = 1.4;
		for (const pier of HARBOR_PIERS) {
			const mp = worldToMapPx(pier.x, pier.z, S, SOUTHEAST_MAP_BOUNDS);
			ctx.save();
			ctx.translate(mp.px, mp.py);
			// Canvas Y grows south (+Z), matching Three.js -yaw when looking down from +Y
			ctx.rotate(-pier.yaw);
			const wPx = Math.max(4, pier.length * pxPerMeter);
			const hPx = Math.max(2.5, pier.width * pxPerMeter);
			ctx.fillRect(-wPx * 0.5, -hPx * 0.5, wPx, hPx);
			ctx.strokeRect(-wPx * 0.5, -hPx * 0.5, wPx, hPx);
			ctx.restore();
		}

		// Optional future custom road layers (currently empty for clean island)
		if (this.blueprint.zoningBlocks.length > 0) {
			ctx.fillStyle = RADAR_COLORS.block;
			for (const blk of this.blueprint.zoningBlocks) {
				ctx.beginPath();
				blk.curbPolygon.forEach((p, i) => {
					const m = worldToMapPx(p.x, p.z, S, SOUTHEAST_MAP_BOUNDS);
					if (i === 0) ctx.moveTo(m.px, m.py);
					else ctx.lineTo(m.px, m.py);
				});
				ctx.closePath();
				ctx.fill();
			}
		}

		const drawRoadPath = (pts: readonly { x: number; z: number }[], closed: boolean) => {
			if (pts.length < 2) return;
			ctx.beginPath();
			pts.forEach((p, i) => {
				const m = worldToMapPx(p.x, p.z, S, SOUTHEAST_MAP_BOUNDS);
				if (i === 0) ctx.moveTo(m.px, m.py);
				else ctx.lineTo(m.px, m.py);
			});
			if (closed) ctx.closePath();
		};

		if (this.blueprint.coastalRingRoad.points.length >= 2) {
			ctx.strokeStyle = RADAR_COLORS.street;
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.lineWidth = Math.max(3.2, this.blueprint.coastalRingRoad.width * pxPerMeter * 1.6);
			drawRoadPath(this.blueprint.coastalRingRoad.points, !!this.blueprint.coastalRingRoad.closed);
			ctx.stroke();
		}

		for (const seg of this.blueprint.innerGrid) {
			if (seg.points.length < 2) continue;
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			if (seg.width >= 18) {
				// Main avenues (20u) stand out cleanly on GPS radar
				ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
				ctx.lineWidth = Math.max(5.4, seg.width * pxPerMeter * 2.1);
				drawRoadPath(seg.points, !!seg.closed);
				ctx.stroke();

				ctx.strokeStyle = '#cbd5e1';
				ctx.lineWidth = Math.max(3.2, seg.width * pxPerMeter * 1.45);
				drawRoadPath(seg.points, !!seg.closed);
				ctx.stroke();
			} else {
				ctx.strokeStyle = '#94a3b8';
				ctx.lineWidth = Math.max(2.2, seg.width * pxPerMeter * 1.35);
				drawRoadPath(seg.points, !!seg.closed);
				ctx.stroke();
			}
		}

		for (const hw of this.blueprint.elevatedHighways) {
			if (hw.sampledPoints.length < 2) continue;
			drawRoadPath(hw.sampledPoints, false);
			ctx.strokeStyle = RADAR_COLORS.highwayCasing;
			ctx.lineWidth = Math.max(6.2, hw.width * pxPerMeter * 2.0);
			ctx.stroke();

			drawRoadPath(hw.sampledPoints, false);
			ctx.strokeStyle = RADAR_COLORS.highway;
			ctx.lineWidth = Math.max(3.8, hw.width * pxPerMeter * 1.45);
			ctx.stroke();
		}

		return canvas;
	}

	/* ------------------------------------------------ 2. HUD Minimap Widget */
	private mountMinimap(): void {
		if (document.getElementById('cb-minimap-root')) return;

		const root = document.createElement('div');
		root.id = 'cb-minimap-root';
		root.setAttribute('role', 'button');
		root.setAttribute('aria-label', 'فتح الخريطة الكاملة');
		root.setAttribute('data-testid', 'radar-minimap');
		root.title = 'اضغط لفتح الخريطة الكاملة (M)';
		root.style.cssText =
			'position:fixed;left:12px;top:52px;z-index:26;' +
			'width:min(208px, 44vw);height:126px;' +
			'border-radius:12px;overflow:hidden;' +
			`background:${RADAR_COLORS.frameBg};` +
			`border:1.5px solid ${RADAR_COLORS.frameBorder};` +
			'box-shadow:0 8px 24px rgba(2,6,23,0.58);' +
			'cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent;' +
			'display:flex;flex-direction:column;';

		const canvasWrap = document.createElement('div');
		canvasWrap.style.cssText = 'position:relative;flex:1;width:100%;overflow:hidden;';

		const canvas = document.createElement('canvas');
		canvas.width = 416;
		canvas.height = 232;
		canvas.style.cssText = 'width:100%;height:100%;display:block;';
		canvasWrap.appendChild(canvas);

		// Floating compass North (N) badge orbiting radar edge
		const north = document.createElement('div');
		north.textContent = 'N';
		north.style.cssText =
			'position:absolute;left:50%;top:6px;transform:translate(-50%,-50%);' +
			'width:18px;height:18px;border-radius:999px;' +
			'background:#0f172a;color:#f8fafc;border:1.5px solid #f59e0b;' +
			'font-family:Inter,Cairo,sans-serif;font-size:10px;font-weight:800;' +
			'display:flex;align-items:center;justify-content:center;pointer-events:none;' +
			'box-shadow:0 2px 6px rgba(0,0,0,0.6);';
		canvasWrap.appendChild(north);

		// Subtle bottom bars: Health (green) & Turbo (blue)
		const bars = document.createElement('div');
		bars.style.cssText =
			'display:flex;gap:3px;padding:3px 4px;background:rgba(7,15,28,0.96);' +
			'border-top:1px solid rgba(148,163,184,0.2);';

		const makeBar = (color: string) => {
			const track = document.createElement('div');
			track.style.cssText =
				'flex:1;height:5px;border-radius:3px;overflow:hidden;background:rgba(148,163,184,0.18);';
			const fill = document.createElement('div');
			fill.style.cssText = `height:100%;width:100%;border-radius:3px;background:${color};transition:width 0.12s linear;`;
			track.appendChild(fill);
			bars.appendChild(track);
			return fill;
		};
		this.healthFill = makeBar(RADAR_COLORS.health);
		this.turboFill = makeBar(RADAR_COLORS.turbo);

		root.appendChild(canvasWrap);
		root.appendChild(bars);
		root.addEventListener('click', () => this.setMapOpen(true));

		document.body.appendChild(root);
		this.miniRoot = root;
		this.miniCanvas = canvas;
		this.miniCtx = canvas.getContext('2d');
		this.northEl = north;
	}

	/* --------------------------------------- 3. Full Interactive Map Modal */
	private mountFullMapModal(): void {
		if (document.getElementById('cb-fullmap-overlay')) return;

		const overlay = document.createElement('div');
		overlay.id = 'cb-fullmap-overlay';
		overlay.setAttribute('data-testid', 'radar-fullmap');
		overlay.style.cssText =
			'position:fixed;inset:0;z-index:10000;display:none;flex-direction:column;' +
			'background:rgba(7,14,26,0.98);backdrop-filter:blur(8px);' +
			'font-family:Cairo,Inter,sans-serif;direction:rtl;color:#f8fafc;';

		// Top bar
		const header = document.createElement('div');
		header.style.cssText =
			'display:flex;align-items:center;justify-content:space-between;gap:12px;' +
			'padding:10px 14px;background:rgba(11,25,44,0.95);' +
			'border-bottom:1px solid rgba(148,163,184,0.22);flex-wrap:wrap;';

		const titleWrap = document.createElement('div');
		titleWrap.style.cssText = 'display:flex;align-items:center;gap:10px;';
		const title = document.createElement('span');
		title.textContent = 'خريطة Southeast BOX';
		title.style.cssText = 'font-size:15px;font-weight:800;letter-spacing:0.2px;';
		const dist = document.createElement('span');
		dist.style.cssText =
			'font-size:12px;font-weight:700;color:#d8b4fe;' +
			'padding:2px 8px;border-radius:6px;background:rgba(168,85,247,0.18);' +
			'border:1px solid rgba(168,85,247,0.45);display:none;';
		titleWrap.appendChild(title);
		titleWrap.appendChild(dist);

		const controls = document.createElement('div');
		controls.style.cssText = 'display:flex;align-items:center;gap:6px;';

		const mkBtn = (label: string, onClick: () => void, accent = false) => {
			const b = document.createElement('button');
			b.type = 'button';
			b.textContent = label;
			b.style.cssText =
				'padding:6px 11px;border-radius:8px;font-family:Cairo,sans-serif;' +
				'font-size:12px;font-weight:700;cursor:pointer;' +
				(accent
					? 'background:rgba(168,85,247,0.22);border:1px solid rgba(168,85,247,0.6);color:#e9d5ff;'
					: 'background:rgba(30,41,59,0.9);border:1px solid rgba(148,163,184,0.3);color:#f8fafc;');
			b.addEventListener('click', onClick);
			return b;
		};

		controls.appendChild(mkBtn('+', () => this.adjustZoom(1.3)));
		controls.appendChild(mkBtn('−', () => this.adjustZoom(1 / 1.3)));
		controls.appendChild(mkBtn('إعادة الضبط', () => this.resetView()));
		const clearBtn = mkBtn('مسح الوجهة', () => this.clearWaypoint(), true);
		clearBtn.style.display = 'none';
		controls.appendChild(clearBtn);
		controls.appendChild(mkBtn('إغلاق (M)', () => this.setMapOpen(false)));

		header.appendChild(titleWrap);
		header.appendChild(controls);

		// Canvas viewport
		const stage = document.createElement('div');
		stage.style.cssText = 'position:relative;flex:1;overflow:hidden;touch-action:none;';

		const fullCanvas = document.createElement('canvas');
		fullCanvas.setAttribute('data-testid', 'radar-fullmap-canvas');
		fullCanvas.style.cssText = 'width:100%;height:100%;display:block;cursor:crosshair;';
		stage.appendChild(fullCanvas);

		const hint = document.createElement('div');
		hint.textContent = 'انقر في أي مكان لتحديد وجهة GPS • اسحب للتحريك • مرّر للتكبير';
		hint.style.cssText =
			'position:absolute;bottom:14px;left:50%;transform:translateX(-50%);' +
			'padding:6px 14px;border-radius:8px;font-size:12px;font-weight:600;' +
			'background:rgba(11,25,44,0.86);border:1px solid rgba(148,163,184,0.28);' +
			'color:#cbd5e1;pointer-events:none;white-space:nowrap;';
		stage.appendChild(hint);

		overlay.appendChild(header);
		overlay.appendChild(stage);
		document.body.appendChild(overlay);

		this.fullOverlay = overlay;
		this.fullCanvas = fullCanvas;
		this.fullCtx = fullCanvas.getContext('2d');
		this.distLabel = dist;
		this.clearBtn = clearBtn;

		this.bindFullMapInput(fullCanvas);
	}

	private bindFullMapInput(canvas: HTMLCanvasElement): void {
		canvas.addEventListener('wheel', (e) => {
			e.preventDefault();
			const rect = canvas.getBoundingClientRect();
			const mx = e.clientX - rect.left;
			const my = e.clientY - rect.top;
			this.zoomAt(mx, my, e.deltaY < 0 ? 1.18 : 1 / 1.18);
		}, { passive: false });

		canvas.addEventListener('pointerdown', (e) => {
			canvas.setPointerCapture(e.pointerId);
			this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
			if (this.activeTouches.size === 1) {
				this.pointerDown = true;
				this.pointerMoved = false;
				this.downX = this.lastX = e.clientX;
				this.downY = this.lastY = e.clientY;
			} else if (this.activeTouches.size === 2) {
				this.pointerDown = false;
				this.pointerMoved = true;
				const pts = Array.from(this.activeTouches.values());
				this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
			}
		});

		canvas.addEventListener('pointermove', (e) => {
			if (!this.activeTouches.has(e.pointerId)) return;
			this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

			if (this.activeTouches.size === 2) {
				const pts = Array.from(this.activeTouches.values());
				const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
				if (this.lastPinchDist > 10 && d > 10) {
					const rect = canvas.getBoundingClientRect();
					const cx = (pts[0].x + pts[1].x) * 0.5 - rect.left;
					const cy = (pts[0].y + pts[1].y) * 0.5 - rect.top;
					this.zoomAt(cx, cy, d / this.lastPinchDist);
				}
				this.lastPinchDist = d;
				return;
			}

			if (!this.pointerDown) return;
			const dx = e.clientX - this.lastX;
			const dy = e.clientY - this.lastY;
			if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 6) {
				this.pointerMoved = true;
			}
			this.lastX = e.clientX;
			this.lastY = e.clientY;
			this.panX += dx;
			this.panY += dy;
			this.clampFullPan();
			this.renderFullMap();
		});

		const finishPointer = (e: PointerEvent, allowTap: boolean) => {
			this.activeTouches.delete(e.pointerId);
			if (this.activeTouches.size < 2) this.lastPinchDist = 0;

			if (allowTap && this.pointerDown && !this.pointerMoved) {
				const rect = canvas.getBoundingClientRect();
				const sx = e.clientX - rect.left;
				const sy = e.clientY - rect.top;
				const baseX = (sx - this.panX) / this.zoom;
				const baseY = (sy - this.panY) / this.zoom;
				const world = mapPxToWorld(baseX, baseY, BASE_MAP_SIZE, SOUTHEAST_MAP_BOUNDS);
				this.setWaypoint(world);
			}
			this.pointerDown = false;
		};

		canvas.addEventListener('pointerup', (e) => finishPointer(e, true));
		canvas.addEventListener('pointercancel', (e) => finishPointer(e, false));
	}

	private handleKeyDown(e: KeyboardEvent): void {
		if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
		if (e.code === 'KeyM') {
			e.preventDefault();
			this.setMapOpen(!this.mapOpen);
		} else if (e.code === 'Escape' && this.mapOpen) {
			e.preventDefault();
			this.setMapOpen(false);
		}
	}

	public setMapOpen(open: boolean): void {
		this.mapOpen = open;
		if (!this.fullOverlay) return;
		this.fullOverlay.style.display = open ? 'flex' : 'none';
		if (open) {
			this.resizeFullCanvas();
			this.resetView();
			this.renderFullMap();
		}
	}

	private resizeFullCanvas(): void {
		if (!this.fullCanvas) return;
		const rect = this.fullCanvas.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		this.fullCanvas.width = Math.round(rect.width * dpr);
		this.fullCanvas.height = Math.round(rect.height * dpr);
		this.fullCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
		this.clampFullPan();
	}

	private resetView(): void {
		if (!this.fullCanvas) return;
		const rect = this.fullCanvas.getBoundingClientRect();
		const fit = Math.min(rect.width / BASE_MAP_SIZE, rect.height / BASE_MAP_SIZE);
		this.zoom = Math.max(0.5, fit * 0.96);
		this.panX = (rect.width - BASE_MAP_SIZE * this.zoom) * 0.5;
		this.panY = (rect.height - BASE_MAP_SIZE * this.zoom) * 0.5;
		this.renderFullMap();
	}

	private adjustZoom(factor: number): void {
		if (!this.fullCanvas) return;
		const rect = this.fullCanvas.getBoundingClientRect();
		this.zoomAt(rect.width * 0.5, rect.height * 0.5, factor);
	}

	private zoomAt(mx: number, my: number, factor: number): void {
		const nextZoom = Math.max(0.45, Math.min(5.0, this.zoom * factor));
		const worldPxX = (mx - this.panX) / this.zoom;
		const worldPxY = (my - this.panY) / this.zoom;
		this.zoom = nextZoom;
		this.panX = mx - worldPxX * this.zoom;
		this.panY = my - worldPxY * this.zoom;
		this.clampFullPan();
		this.renderFullMap();
	}

	private clampFullPan(): void {
		if (!this.fullCanvas) return;
		const rect = this.fullCanvas.getBoundingClientRect();
		this.panX = clampPan(this.panX, this.zoom, rect.width, BASE_MAP_SIZE);
		this.panY = clampPan(this.panY, this.zoom, rect.height, BASE_MAP_SIZE);
	}

	public setRoads(overlay: RadarMapData): void {
		this.blueprint = overlay;
		this.roadGraph = buildRoadGraph(overlay);
		this.baseCanvas = this.bakeBaseMapCanvas();
		if (this.waypoint) {
			const player = this.getActiveActorState();
			this.gpsRoute = computeGpsRoute(this.roadGraph, { x: player.x, z: player.z }, this.waypoint);
			this.updateWaypointUI();
		}
		this.renderMinimap(this.getActiveActorState());
		if (this.mapOpen) this.renderFullMap();
	}

	/* ------------------------------------------- 4. GPS Waypoint Management */
	public setWaypoint(goal: Vec2XZ): void {
		this.waypoint = { x: goal.x, z: goal.z };
		const player = this.getActiveActorState();
		this.gpsRoute = computeGpsRoute(this.roadGraph, { x: player.x, z: player.z }, this.waypoint);
		this.lastRouteStart = { x: player.x, z: player.z };
		this.updateWaypointUI();
		this.renderFullMap();
	}

	public clearWaypoint(): void {
		this.waypoint = null;
		this.gpsRoute = [];
		this.lastRouteStart = null;
		this.updateWaypointUI();
		this.renderFullMap();
	}

	private updateWaypointUI(): void {
		if (this.clearBtn) {
			this.clearBtn.style.display = this.waypoint ? 'inline-block' : 'none';
		}
		if (this.distLabel) {
			if (this.waypoint && this.gpsRoute.length >= 2) {
				const d = computeRouteDistance(this.gpsRoute);
				this.distLabel.textContent = `الوجهة: ${formatDistanceLabel(d)}`;
				this.distLabel.style.display = 'inline-block';
			} else {
				this.distLabel.style.display = 'none';
			}
		}
	}

	/* --------------------------------------------- 5. Actor Pose & Metrics */
	private getActiveActorState(): {
		x: number;
		z: number;
		heading: number;
		health: number;
		turbo: number;
	} {
		const chars = this.world.characters || [];
		const activeChar = chars.length > 0 ? chars[0] : null;
		const vehicle = activeChar?.controlledObject || null;

		let x = 0;
		let z = 60;
		let heading = this.lastHeading;
		let turbo = 1.0;

		if (vehicle?.position) {
			x = vehicle.position.x;
			z = vehicle.position.z;
			const v = vehicle as any;
			const fwd = v.forward || null;
			if (fwd && typeof fwd.x === 'number') {
				heading = Math.atan2(fwd.x, -fwd.z);
			} else if (v.rotation) {
				heading = -v.rotation.y;
			}
			const speed = v.speed ?? 0;
			turbo = Math.max(0.18, Math.min(1.0, 1.0 - Math.abs(speed) * 0.008));
		} else if (activeChar?.position) {
			x = activeChar.position.x;
			z = activeChar.position.z;
			// Camera look direction keeps radar forward-up smoothly in third-person!
			const cam = this.world.camera;
			if (cam) {
				const fwdX = -cam.matrixWorld.elements[8];
				const fwdZ = -cam.matrixWorld.elements[10];
				if (Math.hypot(fwdX, fwdZ) > 1e-3) {
					heading = Math.atan2(fwdX, -fwdZ);
				}
			}
			const sprinting = !!(activeChar as any)?.actions?.run?.isPressed;
			turbo = sprinting ? 0.62 : 1.0;
		} else if (this.world.camera) {
			x = this.world.camera.position.x;
			z = this.world.camera.position.z;
		}

		this.lastHeading = heading;
		return { x, z, heading, health: 1.0, turbo };
	}

	/* ---------------------------------------------- 6. Render Minimap & Map */
	private startLoop(): void {
		const tick = (now: number) => {
			if (this.disposed) return;
			this.rafId = requestAnimationFrame(tick);
			// Throttle Canvas 2D redraw to ~24 FPS (ultra-light CPU, zero impact on 90 FPS 3D loop)
			if (now - this.lastDrawMs < 42) return;
			this.lastDrawMs = now;

			const state = this.getActiveActorState();
			if (this.waypoint) {
				const moved = this.lastRouteStart
					? Math.hypot(state.x - this.lastRouteStart.x, state.z - this.lastRouteStart.z)
					: Infinity;
				if (moved > 35) {
					this.gpsRoute = computeGpsRoute(this.roadGraph, { x: state.x, z: state.z }, this.waypoint);
					this.lastRouteStart = { x: state.x, z: state.z };
					this.updateWaypointUI();
				}
			}

			this.renderMinimap(state);
			if (this.mapOpen) this.renderFullMap(state);
		};
		this.rafId = requestAnimationFrame(tick);
	}

	private renderMinimap(state: {
		x: number;
		z: number;
		heading: number;
		health: number;
		turbo: number;
	}): void {
		const ctx = this.miniCtx;
		const canvas = this.miniCanvas;
		if (!ctx || !canvas) return;

		const W = canvas.width;
		const H = canvas.height;
		const cx = W * 0.5;
		const cy = H * 0.5;

		ctx.fillStyle = RADAR_COLORS.ocean;
		ctx.fillRect(0, 0, W, H);

		// Fit the entire 3600x3600m island, coastline, Southern Harbor piers, ocean & roads cleanly
		const fitScale = Math.min(W / BASE_MAP_SIZE, H / BASE_MAP_SIZE) * 0.96;
		const playerMap = worldToMapPx(state.x, state.z, BASE_MAP_SIZE, SOUTHEAST_MAP_BOUNDS);
		const mapCenterPx = BASE_MAP_SIZE * 0.5;

		ctx.save();
		ctx.translate(cx, cy);
		ctx.scale(fitScale, fitScale);
		ctx.translate(-mapCenterPx, -mapCenterPx);

		ctx.drawImage(this.baseCanvas, 0, 0);

		// Glowing purple GPS route on minimap
		if (this.gpsRoute.length >= 2) {
			ctx.save();
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.beginPath();
			this.gpsRoute.forEach((p, i) => {
				const mp = worldToMapPx(p.x, p.z, BASE_MAP_SIZE, SOUTHEAST_MAP_BOUNDS);
				if (i === 0) ctx.moveTo(mp.px, mp.py);
				else ctx.lineTo(mp.px, mp.py);
			});
			ctx.strokeStyle = RADAR_COLORS.gpsGlow;
			ctx.lineWidth = 14;
			ctx.stroke();
			ctx.strokeStyle = RADAR_COLORS.gps;
			ctx.lineWidth = 6.5;
			ctx.stroke();
			ctx.restore();
		}

		// Waypoint dot inside world space
		if (this.waypoint) {
			const wp = worldToMapPx(this.waypoint.x, this.waypoint.z, BASE_MAP_SIZE, SOUTHEAST_MAP_BOUNDS);
			ctx.beginPath();
			ctx.arc(wp.px, wp.py, 12, 0, Math.PI * 2);
			ctx.fillStyle = RADAR_COLORS.gps;
			ctx.fill();
			ctx.lineWidth = 4;
			ctx.strokeStyle = '#ffffff';
			ctx.stroke();
		}

		// Sharp white player arrow positioned accurately on the 3600x3600m island
		ctx.save();
		ctx.translate(playerMap.px, playerMap.py);
		ctx.rotate(state.heading);
		const ps = 24;
		ctx.beginPath();
		ctx.moveTo(0, -ps * 1.25);
		ctx.lineTo(ps * 0.85, ps * 0.95);
		ctx.lineTo(0, ps * 0.42);
		ctx.lineTo(-ps * 0.85, ps * 0.95);
		ctx.closePath();
		ctx.fillStyle = RADAR_COLORS.playerArrow;
		ctx.shadowColor = 'rgba(0,0,0,0.85)';
		ctx.shadowBlur = 6;
		ctx.fill();
		ctx.lineWidth = 3.5;
		ctx.strokeStyle = '#0f172a';
		ctx.stroke();
		ctx.restore();

		ctx.restore();

		// Fixed North (N) indicator at top edge of North-up radar overview
		if (this.northEl && this.miniCanvas) {
			this.northEl.style.left = '50%';
			this.northEl.style.top = '11px';
		}

		if (this.healthFill) this.healthFill.style.width = `${Math.round(state.health * 100)}%`;
		if (this.turboFill) this.turboFill.style.width = `${Math.round(state.turbo * 100)}%`;
	}

	private renderFullMap(stateOverride?: {
		x: number;
		z: number;
		heading: number;
	}): void {
		const ctx = this.fullCtx;
		const canvas = this.fullCanvas;
		if (!ctx || !canvas) return;

		const rect = canvas.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;

		const state = stateOverride ?? this.getActiveActorState();

		ctx.fillStyle = RADAR_COLORS.ocean;
		ctx.fillRect(0, 0, rect.width, rect.height);

		ctx.save();
		ctx.translate(this.panX, this.panY);
		ctx.scale(this.zoom, this.zoom);

		ctx.drawImage(this.baseCanvas, 0, 0);

		// Glowing purple GPS route line
		if (this.gpsRoute.length >= 2) {
			ctx.save();
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';
			ctx.beginPath();
			this.gpsRoute.forEach((p, i) => {
				const mp = worldToMapPx(p.x, p.z, BASE_MAP_SIZE, SOUTHEAST_MAP_BOUNDS);
				if (i === 0) ctx.moveTo(mp.px, mp.py);
				else ctx.lineTo(mp.px, mp.py);
			});
			ctx.strokeStyle = RADAR_COLORS.gpsGlow;
			ctx.lineWidth = Math.max(4, 10 / this.zoom);
			ctx.stroke();
			ctx.strokeStyle = RADAR_COLORS.gps;
			ctx.lineWidth = Math.max(2, 4.2 / this.zoom);
			ctx.stroke();
			ctx.restore();
		}

		// Waypoint pin marker
		if (this.waypoint) {
			const wp = worldToMapPx(this.waypoint.x, this.waypoint.z, BASE_MAP_SIZE, SOUTHEAST_MAP_BOUNDS);
			const r = 8 / this.zoom;
			ctx.beginPath();
			ctx.arc(wp.px, wp.py, r * 1.6, 0, Math.PI * 2);
			ctx.fillStyle = 'rgba(168,85,247,0.3)';
			ctx.fill();
			ctx.beginPath();
			ctx.arc(wp.px, wp.py, r, 0, Math.PI * 2);
			ctx.fillStyle = RADAR_COLORS.gps;
			ctx.fill();
			ctx.lineWidth = 2.2 / this.zoom;
			ctx.strokeStyle = '#ffffff';
			ctx.stroke();
		}

		// Player arrow rotated to heading
		const pm = worldToMapPx(state.x, state.z, BASE_MAP_SIZE, SOUTHEAST_MAP_BOUNDS);
		const ps = 10 / this.zoom;
		ctx.save();
		ctx.translate(pm.px, pm.py);
		ctx.rotate(state.heading);
		ctx.beginPath();
		ctx.moveTo(0, -ps * 1.2);
		ctx.lineTo(ps * 0.85, ps);
		ctx.lineTo(0, ps * 0.45);
		ctx.lineTo(-ps * 0.85, ps);
		ctx.closePath();
		ctx.fillStyle = RADAR_COLORS.playerArrow;
		ctx.fill();
		ctx.lineWidth = 1.8 / this.zoom;
		ctx.strokeStyle = '#0f172a';
		ctx.stroke();
		ctx.restore();

		ctx.restore();
	}

	public dispose(): void {
		this.disposed = true;
		cancelAnimationFrame(this.rafId);
		window.removeEventListener('keydown', this.onKeyDownBound);
		window.removeEventListener('resize', this.onResizeBound);
		delete (window as any).CRAYBOX_RADAR;
		this.miniRoot?.remove();
		this.fullOverlay?.remove();
		this.miniRoot = null;
		this.fullOverlay = null;
		this.miniCanvas = null;
		this.fullCanvas = null;
		this.miniCtx = null;
		this.fullCtx = null;
	}
}
