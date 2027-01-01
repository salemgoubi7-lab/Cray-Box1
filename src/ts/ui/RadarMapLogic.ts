import { WorldConfig } from '../config/WorldConfig';
import { Vec2XZ } from '../maps/southeast_box/SoutheastBoxIsland';
import { EXACT_COAST_BOUNDS } from '../maps/southeast_box/exactCoastline';

export interface RadarRoadSegment {
	points: readonly { x: number; z: number }[];
	width: number;
	closed?: boolean;
}

export interface RadarHighway {
	sampledPoints: readonly { x: number; z: number }[];
	width: number;
}

export interface RadarZoningBlock {
	curbPolygon: readonly { x: number; z: number }[];
}

export interface RadarMapData {
	coastalRingRoad: RadarRoadSegment;
	innerGrid: readonly RadarRoadSegment[];
	elevatedHighways: readonly RadarHighway[];
	zoningBlocks: readonly RadarZoningBlock[];
}

/* -------------------------------------------------------------------------- */
/*                          Approved Color Palette                            */
/* -------------------------------------------------------------------------- */

export const RADAR_COLORS = {
	ocean: '#0b192c',
	land: '#1e293b',
	block: '#273449',
	beach: '#d6c4a1',
	street: '#64748b',
	highway: '#f59e0b',
	highwayCasing: '#0f172a',
	gps: '#a855f7',
	gpsGlow: 'rgba(168, 85, 247, 0.45)',
	health: '#22c55e',
	turbo: '#3b82f6',
	playerArrow: '#f8fafc',
	frameBorder: 'rgba(148, 163, 184, 0.32)',
	frameBg: 'rgba(11, 25, 44, 0.94)',
} as const;

/* -------------------------------------------------------------------------- */
/*                         World <-> Map Projection                           */
/* -------------------------------------------------------------------------- */

export interface MapPoint {
	px: number;
	py: number;
}

/**
 * Focus bounds covering Southeast BOX island + bridges comfortably on the
 * baked 2D canvas so the island fills ~88% of the map texture at high sharpness.
 */
export interface MapBounds {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	spanX: number;
	spanZ: number;
}

const MAP_PAD = 420;
const RAW_SPAN = Math.max(
	EXACT_COAST_BOUNDS.width + MAP_PAD * 2,
	EXACT_COAST_BOUNDS.depth + MAP_PAD * 2
);

export const SOUTHEAST_MAP_BOUNDS: MapBounds = {
	minX: EXACT_COAST_BOUNDS.centerX - RAW_SPAN * 0.5,
	maxX: EXACT_COAST_BOUNDS.centerX + RAW_SPAN * 0.5,
	minZ: EXACT_COAST_BOUNDS.centerZ - RAW_SPAN * 0.5,
	maxZ: EXACT_COAST_BOUNDS.centerZ + RAW_SPAN * 0.5,
	spanX: RAW_SPAN,
	spanZ: RAW_SPAN,
};

export function worldToMapPx(
	worldX: number,
	worldZ: number,
	canvasSize: number,
	bounds: MapBounds = SOUTHEAST_MAP_BOUNDS
): MapPoint {
	return {
		px: ((worldX - bounds.minX) / bounds.spanX) * canvasSize,
		py: ((worldZ - bounds.minZ) / bounds.spanZ) * canvasSize,
	};
}

export function mapPxToWorld(
	px: number,
	py: number,
	canvasSize: number,
	bounds: MapBounds = SOUTHEAST_MAP_BOUNDS
): Vec2XZ {
	return {
		x: bounds.minX + (px / canvasSize) * bounds.spanX,
		z: bounds.minZ + (py / canvasSize) * bounds.spanZ,
	};
}

export function clampPan(offset: number, zoom: number, viewSize: number, mapSize: number): number {
	const scaled = mapSize * zoom;
	if (scaled <= viewSize) {
		return (viewSize - scaled) * 0.5;
	}
	const minOffset = viewSize - scaled;
	const maxOffset = 0;
	return Math.max(minOffset, Math.min(maxOffset, offset));
}

export function formatDistanceLabel(meters: number): string {
	if (!Number.isFinite(meters) || meters < 0) return '0 م';
	if (meters >= 1000) {
		return `${(meters / 1000).toFixed(2)} كم`;
	}
	return `${Math.round(meters)} م`;
}

/* -------------------------------------------------------------------------- */
/*                     Lightweight Street-Following GPS                       */
/* -------------------------------------------------------------------------- */

export interface RoadGraphNode {
	x: number;
	z: number;
	neighbors: { to: number; cost: number }[];
}

export interface RoadGraph {
	nodes: RoadGraphNode[];
}

function addNodeOrReuse(nodes: RoadGraphNode[], x: number, z: number, mergeDist: number): number {
	for (let i = 0; i < nodes.length; i += 1) {
		if (Math.hypot(nodes[i].x - x, nodes[i].z - z) <= mergeDist) {
			return i;
		}
	}
	nodes.push({ x, z, neighbors: [] });
	return nodes.length - 1;
}

function linkNodes(nodes: RoadGraphNode[], a: number, b: number, speedFactor: number): void {
	if (a === b) return;
	const dist = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
	if (dist < 1e-2) return;
	const cost = dist * speedFactor;
	if (!nodes[a].neighbors.some((e) => e.to === b)) {
		nodes[a].neighbors.push({ to: b, cost });
	}
	if (!nodes[b].neighbors.some((e) => e.to === a)) {
		nodes[b].neighbors.push({ to: a, cost });
	}
}

/**
 * Build a compact navigation graph from RadarMapData (built once).
 * Elevated highways receive a slight cost preference (0.85x) like real GTA GPS routing.
 */
export function buildRoadGraph(bp: RadarMapData): RoadGraph {
	const nodes: RoadGraphNode[] = [];
	const mergeDist = 28;

	const ingestChain = (
		pts: readonly { x: number; z: number }[],
		closed: boolean,
		speedFactor: number,
		step: number
	) => {
		if (pts.length < 2) return;
		const sampled: number[] = [];
		for (let i = 0; i < pts.length; i += step) {
			sampled.push(addNodeOrReuse(nodes, pts[i].x, pts[i].z, mergeDist));
		}
		if ((pts.length - 1) % step !== 0) {
			const last = pts[pts.length - 1];
			sampled.push(addNodeOrReuse(nodes, last.x, last.z, mergeDist));
		}
		for (let i = 0; i < sampled.length - 1; i += 1) {
			linkNodes(nodes, sampled[i], sampled[i + 1], speedFactor);
		}
		if (closed && sampled.length >= 3) {
			linkNodes(nodes, sampled[sampled.length - 1], sampled[0], speedFactor);
		}
	};

	// Coastal ring road
	ingestChain(bp.coastalRingRoad.points, true, 0.95, 2);

	// Inner city grid streets
	for (const seg of bp.innerGrid) {
		ingestChain(seg.points, !!seg.closed, 1.0, seg.closed ? 2 : 1);
	}

	// Elevated highways (preferred slightly for long trips)
	for (const hw of bp.elevatedHighways) {
		ingestChain(hw.sampledPoints, false, 0.85, 3);
	}

	// Connect nearby road/bridge intersections across districts (< 145 m) for seamless routing
	const n = nodes.length;
	for (let i = 0; i < n; i += 1) {
		for (let j = i + 1; j < n; j += 1) {
			const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].z - nodes[j].z);
			if (d > mergeDist && d < 145) {
				// Avoid shortcutting huge distances by penalizing connector links mildly
				if (!nodes[i].neighbors.some((e) => e.to === j)) {
					linkNodes(nodes, i, j, 1.28);
				}
			}
		}
	}

	return { nodes };
}

function findNearestNode(nodes: readonly RoadGraphNode[], p: Vec2XZ): number {
	let bestIdx = 0;
	let bestDist = Infinity;
	for (let i = 0; i < nodes.length; i += 1) {
		const d = Math.hypot(nodes[i].x - p.x, nodes[i].z - p.z);
		if (d < bestDist) {
			bestDist = d;
			bestIdx = i;
		}
	}
	return bestIdx;
}

/**
 * Compute a smooth street-following GPS route polyline from `start` to `goal`.
 * Falls back cleanly to a direct segment when start & goal are very close.
 */
export function computeGpsRoute(graph: RoadGraph, start: Vec2XZ, goal: Vec2XZ): Vec2XZ[] {
	const directDist = Math.hypot(goal.x - start.x, goal.z - start.z);
	if (graph.nodes.length === 0 || directDist < 120) {
		return [{ x: start.x, z: start.z }, { x: goal.x, z: goal.z }];
	}

	const sIdx = findNearestNode(graph.nodes, start);
	const gIdx = findNearestNode(graph.nodes, goal);
	if (sIdx === gIdx) {
		return [{ x: start.x, z: start.z }, { x: goal.x, z: goal.z }];
	}

	const n = graph.nodes.length;
	const dist = new Float64Array(n);
	const prev = new Int32Array(n);
	const visited = new Uint8Array(n);
	dist.fill(Infinity);
	prev.fill(-1);
	dist[sIdx] = 0;

	for (let iter = 0; iter < n; iter += 1) {
		let u = -1;
		let best = Infinity;
		for (let i = 0; i < n; i += 1) {
			if (!visited[i] && dist[i] < best) {
				best = dist[i];
				u = i;
			}
		}
		if (u === -1 || u === gIdx) break;
		visited[u] = 1;

		const edges = graph.nodes[u].neighbors;
		for (let k = 0; k < edges.length; k += 1) {
			const e = edges[k];
			if (visited[e.to]) continue;
			const nd = best + e.cost;
			if (nd < dist[e.to]) {
				dist[e.to] = nd;
				prev[e.to] = u;
			}
		}
	}

	if (!Number.isFinite(dist[gIdx])) {
		return [{ x: start.x, z: start.z }, { x: goal.x, z: goal.z }];
	}

	const path: Vec2XZ[] = [];
	let cur = gIdx;
	while (cur !== -1) {
		path.push({ x: graph.nodes[cur].x, z: graph.nodes[cur].z });
		if (cur === sIdx) break;
		cur = prev[cur];
	}
	path.reverse();

	// Prepend exact player location and append exact clicked waypoint pin
	return [{ x: start.x, z: start.z }, ...path, { x: goal.x, z: goal.z }];
}

export function computeRouteDistance(route: readonly Vec2XZ[]): number {
	let total = 0;
	for (let i = 1; i < route.length; i += 1) {
		total += Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z);
	}
	return total;
}

export function clampWorldCoord(x: number, z: number): Vec2XZ {
	const lim = WorldConfig.WORLD_HALF;
	return {
		x: Math.max(-lim, Math.min(lim, x)),
		z: Math.max(-lim, Math.min(lim, z)),
	};
}
