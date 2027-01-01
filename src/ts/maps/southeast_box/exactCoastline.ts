/**
 * High-resolution smooth Southeast BOX coastline and U-shaped Southern Harbor
 * extracted directly from public/assets/aistudio/image_2b9397ac_c143d3b8.jpg (1024x1024).
 *
 * World scale: 3600 x 3600 meters centered at (0, 0) (X in [-1800, 1800], Z in [-1758, 1754]).
 * Smooth natural perimeter (Chaikin subdivision, 324 vertices, 0 self-intersections)
 * paired with razor-sharp engineered concrete harbor walls and rectangular piers.
 */

export interface Vec2XZ {
	x: number;
	z: number;
}

export const ISLAND_WORLD_SIZE = 3600;
export const ISLAND_HALF_SIZE = 1800;

export const REF_IMAGE_SIZE = 1024;
const REF_MIN_X = 87;
const REF_MAX_X = 952;
const REF_MIN_Y = 108;
const REF_MAX_Y = 953;
const REF_CENTER_X = (REF_MIN_X + REF_MAX_X) * 0.5; // 519.5
const REF_CENTER_Y = (REF_MIN_Y + REF_MAX_Y) * 0.5; // 530.5
export const REF_WORLD_SCALE = ISLAND_WORLD_SIZE / Math.max(REF_MAX_X - REF_MIN_X, REF_MAX_Y - REF_MIN_Y);

/** Convert a 1024x1024 reference-image pixel coordinate to world XZ metres centered at (0,0). */
export function refPxToWorldXZ(px: number, py: number): [number, number] {
	return [
		Math.round((px - REF_CENTER_X) * REF_WORLD_SCALE * 100) / 100,
		Math.round((py - REF_CENTER_Y) * REF_WORLD_SCALE * 100) / 100,
	];
}

/** Raw 96-point clean polygon traced clockwise from the reference image (0 self-intersections). */
const RAW_COAST_PX: readonly [number, number][] = [
	[490, 108], [534, 108], [560, 112], [583, 124], [618, 125], [646, 150],
	[657, 181], [668, 194], [752, 229], [790, 228], [813, 215], [858, 211],
	[877, 198], [899, 203], [899, 215], [917, 246], [911, 277], [930, 319],
	[911, 350], [913, 375], [893, 383], [866, 430], [857, 504], [870, 529],
	[877, 566], [938, 629], [939, 655], [952, 680], [951, 698], [923, 715],
	[912, 732], [916, 791], [884, 814], [867, 854], [831, 866], [792, 852],
	// Crisp U-shaped Southern Harbor seawall (indices 36..55)
	[780, 841], [762, 840], [743, 781], [751, 765], [733, 732], [716, 716],
	[643, 696], [588, 701], [560, 715], [552, 731], [510, 756], [474, 753],
	[458, 769], [444, 799], [444, 819], [452, 846], [453, 888], [560, 892],
	[566, 901], [562, 941],
	// SW curved shore, western headland, and NW cove back to northern lobe (56..95)
	[411, 943], [399, 950], [363, 953], [333, 938], [297, 932], [241, 953],
	[210, 914], [178, 903], [166, 876], [140, 846], [149, 789], [133, 742],
	[150, 707], [152, 686], [144, 660], [131, 645], [131, 625], [118, 616],
	[101, 620], [87, 594], [91, 562], [99, 536], [98, 499], [90, 490],
	[90, 474], [124, 436], [142, 431], [197, 433], [224, 459], [250, 459],
	[267, 452], [334, 400], [348, 378], [344, 332], [343, 322], [359, 317],
	[393, 284], [410, 249], [414, 197], [431, 156],
];

/** Corner-cutting Chaikin smoothing for silky natural coastal curves. */
function chaikinOpen(pts: readonly [number, number][], iterations: number): [number, number][] {
	let cur: [number, number][] = pts.map(([x, y]) => [x, y]);
	for (let it = 0; it < iterations; it += 1) {
		const next: [number, number][] = [cur[0]];
		for (let i = 0; i < cur.length - 1; i += 1) {
			const a = cur[i];
			const b = cur[i + 1];
			next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
			next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
		}
		next.push(cur[cur.length - 1]);
		cur = next;
	}
	return cur;
}

const HARBOR_WALL_PX = RAW_COAST_PX.slice(36, 56); // 20 crisp engineered concrete points
const ORGANIC_COAST_PX = RAW_COAST_PX.slice(56).concat(RAW_COAST_PX.slice(0, 36));
const SMOOTHED_ORGANIC_PX = chaikinOpen(ORGANIC_COAST_PX, 2);

/** Number of leading vertices belonging to the crisp U-shaped Southern Harbor seawall. */
export const HARBOR_WALL_VERTEX_COUNT = HARBOR_WALL_PX.length;

/** Complete 324-vertex smooth coastline in world metres [x, z] centered at (0, 0). */
export const EXACT_OUTER_COAST_XZ: readonly [number, number][] = HARBOR_WALL_PX
	.concat(SMOOTHED_ORGANIC_PX)
	.map(([px, py]) => refPxToWorldXZ(px, py));

/** Same coastline as Vec2XZ objects for geometry/UI helpers. */
export const EXACT_OUTER_COAST_VEC2: readonly Vec2XZ[] = EXACT_OUTER_COAST_XZ.map(([x, z]) => ({
	x,
	z,
}));

/**
 * Returns true if edge `i -> (i+1)` lies along the engineered U-shaped Southern Harbor
 * concrete seawall (as opposed to a smooth natural sandy beach / cove).
 */
export function isHarborWallEdge(edgeIndex: number): boolean {
	return edgeIndex >= 0 && edgeIndex < HARBOR_WALL_VERTEX_COUNT - 1;
}

/** Rectangular concrete piers & docks protruding into the U-shaped Southern Harbor. */
export interface HarborPierSpec {
	id: string;
	label: string;
	/** Center world XZ metres. */
	x: number;
	z: number;
	/** Length along local X axis (metres). */
	length: number;
	/** Width along local Z axis (metres). */
	width: number;
	/** Rotation around Y axis (radians, Three.js right-handed). */
	yaw: number;
}

function makePier(
	id: string,
	label: string,
	cxPx: number,
	cyPx: number,
	lenPx: number,
	widPx: number,
	yawRad: number
): HarborPierSpec {
	const [x, z] = refPxToWorldXZ(cxPx, cyPx);
	return {
		id,
		label,
		x,
		z,
		length: Math.round(lenPx * REF_WORLD_SCALE * 100) / 100,
		width: Math.round(widPx * REF_WORLD_SCALE * 100) / 100,
		yaw: yawRad,
	};
}

/** Authoritative rectangular concrete piers matching the reference image Southern Harbor. */
export const HARBOR_PIERS: readonly HarborPierSpec[] = [
	// Main wide southern cargo terminal breakwater extending East
	makePier('pier_west_cargo', 'South Cargo Terminal Pier', 508, 918, 120, 50, 0.0),
	// Parallel narrower rectangular finger pier extending East above cargo terminal
	makePier('pier_west_upper', 'West Upper Finger Pier', 484, 833, 76, 17, 0.0),
	// Small angled concrete jetty inside NW corner of the U-shaped harbor
	makePier('pier_nw_corner', 'Northwest Harbor Jetty', 514, 752, 42, 13, -0.52),
	// East upper rectangular finger pier extending WSW into harbor
	makePier('pier_east_upper', 'East Upper Finger Pier', 730, 762, 48, 16, 0.30),
	// East lower rectangular pier / breakwater at the harbor mouth
	makePier('pier_east_lower', 'East Lower Harbor Pier', 754, 830, 74, 18, 0.30),
];

export interface CoastBounds {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	width: number;
	depth: number;
	centerX: number;
	centerZ: number;
}

function computeCoastBounds(): CoastBounds {
	let minX = Infinity;
	let maxX = -Infinity;
	let minZ = Infinity;
	let maxZ = -Infinity;
	for (let i = 0; i < EXACT_OUTER_COAST_XZ.length; i += 1) {
		const [x, z] = EXACT_OUTER_COAST_XZ[i];
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (z < minZ) minZ = z;
		if (z > maxZ) maxZ = z;
	}
	return {
		minX,
		maxX,
		minZ,
		maxZ,
		width: maxX - minX,
		depth: maxZ - minZ,
		centerX: (minX + maxX) * 0.5,
		centerZ: (minZ + maxZ) * 0.5,
	};
}

export const EXACT_COAST_BOUNDS: CoastBounds = computeCoastBounds();

/* -------------------------------------------------------------------------- */
/*                         Pure 2D Polygon Utilities                          */
/* -------------------------------------------------------------------------- */

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function distanceToSegment2D(
	x: number,
	z: number,
	ax: number,
	az: number,
	bx: number,
	bz: number
): number {
	const abx = bx - ax;
	const abz = bz - az;
	const lenSq = abx * abx + abz * abz;
	if (lenSq < 1e-8) return Math.hypot(x - ax, z - az);
	const t = clamp01(((x - ax) * abx + (z - az) * abz) / lenSq);
	return Math.hypot(x - (ax + abx * t), z - (az + abz * t));
}

export function pointInPolygonXZ(
	x: number,
	z: number,
	poly: readonly [number, number][] = EXACT_OUTER_COAST_XZ
): boolean {
	let inside = false;
	const n = poly.length;
	for (let i = 0, j = n - 1; i < n; j = i++) {
		const [ax, az] = poly[j];
		const [bx, bz] = poly[i];
		const intersects =
			(az > z) !== (bz > z) &&
			x < ((bx - ax) * (z - az)) / (bz - az + 1e-12) + ax;
		if (intersects) inside = !inside;
	}
	return inside;
}

export function signedDistanceToPolygonXZ(
	x: number,
	z: number,
	poly: readonly [number, number][] = EXACT_OUTER_COAST_XZ
): number {
	let inside = false;
	let minDistSq = Infinity;
	const n = poly.length;
	for (let i = 0, j = n - 1; i < n; j = i++) {
		const [ax, az] = poly[j];
		const [bx, bz] = poly[i];
		const intersects =
			(az > z) !== (bz > z) &&
			x < ((bx - ax) * (z - az)) / (bz - az + 1e-12) + ax;
		if (intersects) inside = !inside;
		const d = distanceToSegment2D(x, z, ax, az, bx, bz);
		const dSq = d * d;
		if (dSq < minDistSq) minDistSq = dSq;
	}
	const minDist = Math.sqrt(minDistSq);
	return inside ? -minDist : minDist;
}

/** Closest signed-distance + nearest edge index (harbor wall vs curved sandy beach). */
export function nearestCoastEdge(
	x: number,
	z: number,
	poly: readonly [number, number][] = EXACT_OUTER_COAST_XZ
): { edgeIndex: number; dist: number; signedDist: number } {
	let inside = false;
	let minDistSq = Infinity;
	let bestEdge = 0;
	const n = poly.length;
	for (let i = 0; i < n; i += 1) {
		const j = (i + 1) % n;
		const [ax, az] = poly[i];
		const [bx, bz] = poly[j];
		const intersects =
			(az > z) !== (bz > z) &&
			x < ((bx - ax) * (z - az)) / (bz - az + 1e-12) + ax;
		if (intersects) inside = !inside;
		const d = distanceToSegment2D(x, z, ax, az, bx, bz);
		const dSq = d * d;
		if (dSq < minDistSq) {
			minDistSq = dSq;
			bestEdge = i;
		}
	}
	const dist = Math.sqrt(minDistSq);
	return { edgeIndex: bestEdge, dist, signedDist: inside ? -dist : dist };
}

/** Signed distance to the nearest rectangular concrete harbor pier (negative = on pier). */
export function signedDistanceToHarborPiers(x: number, z: number): number {
	let best = Infinity;
	for (let i = 0; i < HARBOR_PIERS.length; i += 1) {
		const p = HARBOR_PIERS[i];
		const dx = x - p.x;
		const dz = z - p.z;
		// Inverse rotation around Y
		const cos = Math.cos(p.yaw);
		const sin = Math.sin(p.yaw);
		const lx = dx * cos - dz * sin;
		const lz = dx * sin + dz * cos;
		const qx = Math.abs(lx) - p.length * 0.5;
		const qz = Math.abs(lz) - p.width * 0.5;
		const outDist = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
		const inDist = Math.min(Math.max(qx, qz), 0);
		const d = outDist + inDist;
		if (d < best) best = d;
	}
	return best;
}

/** Signed area in XZ plane (+ => CW when viewing down from +Y with +Z south). */
export function polygonSignedAreaXZ(poly: readonly [number, number][]): number {
	let sum = 0;
	for (let i = 0; i < poly.length; i += 1) {
		const [ax, az] = poly[i];
		const [bx, bz] = poly[(i + 1) % poly.length];
		sum += ax * bz - bx * az;
	}
	return sum * 0.5;
}

/** Outward unit normal of edge `edgeIndex -> edgeIndex+1` pointing into open sea. */
export function getCoastEdgeOutwardNormal(
	edgeIndex: number,
	poly: readonly [number, number][] = EXACT_OUTER_COAST_XZ
): [number, number] {
	const n = poly.length;
	const a = poly[edgeIndex % n];
	const b = poly[(edgeIndex + 1) % n];
	const dx = b[0] - a[0];
	const dz = b[1] - a[1];
	const len = Math.hypot(dx, dz) || 1;
	const sign = polygonSignedAreaXZ(poly) >= 0 ? 1 : -1;
	return [(dz / len) * sign, (-dx / len) * sign];
}

/* -------------------------------------------------------------------------- */
/*          Fast Exact Edge-Chunk AABB Accelerator for 1024x1024 SDFs         */
/* -------------------------------------------------------------------------- */

interface CoastEdgeChunk {
	start: number;
	end: number;
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
}

const CHUNK_SIZE = 12;
const COAST_CHUNKS: readonly CoastEdgeChunk[] = (() => {
	const chunks: CoastEdgeChunk[] = [];
	const n = EXACT_OUTER_COAST_XZ.length;
	for (let s = 0; s < n; s += CHUNK_SIZE) {
		const e = Math.min(n, s + CHUNK_SIZE);
		let minX = Infinity;
		let maxX = -Infinity;
		let minZ = Infinity;
		let maxZ = -Infinity;
		for (let i = s; i < e; i += 1) {
			const [ax, az] = EXACT_OUTER_COAST_XZ[i];
			const [bx, bz] = EXACT_OUTER_COAST_XZ[(i + 1) % n];
			if (ax < minX) minX = ax;
			if (bx < minX) minX = bx;
			if (ax > maxX) maxX = ax;
			if (bx > maxX) maxX = bx;
			if (az < minZ) minZ = az;
			if (bz < minZ) minZ = bz;
			if (az > maxZ) maxZ = az;
			if (bz > maxZ) maxZ = bz;
		}
		chunks.push({ start: s, end: e, minX, maxX, minZ, maxZ });
	}
	return chunks;
})();

const COAST_EDGE_COUNT = EXACT_OUTER_COAST_XZ.length;
const COAST_AX = new Float64Array(COAST_EDGE_COUNT);
const COAST_AZ = new Float64Array(COAST_EDGE_COUNT);
const COAST_BX = new Float64Array(COAST_EDGE_COUNT);
const COAST_BZ = new Float64Array(COAST_EDGE_COUNT);
const COAST_ABX = new Float64Array(COAST_EDGE_COUNT);
const COAST_ABZ = new Float64Array(COAST_EDGE_COUNT);
const COAST_INV_LENSQ = new Float64Array(COAST_EDGE_COUNT);
for (let i = 0; i < COAST_EDGE_COUNT; i += 1) {
	const [ax, az] = EXACT_OUTER_COAST_XZ[i];
	const [bx, bz] = EXACT_OUTER_COAST_XZ[(i + 1) % COAST_EDGE_COUNT];
	const abx = bx - ax;
	const abz = bz - az;
	const lenSq = abx * abx + abz * abz;
	COAST_AX[i] = ax;
	COAST_AZ[i] = az;
	COAST_BX[i] = bx;
	COAST_BZ[i] = bz;
	COAST_ABX[i] = abx;
	COAST_ABZ[i] = abz;
	COAST_INV_LENSQ[i] = lenSq > 1e-8 ? 1 / lenSq : 0;
}

/**
 * Exact, allocation-free closest coast edge + signed distance query using
 * chunk AABB pruning. Orders of magnitude faster than brute force for 1024x1024 bakes.
 */
export function nearestCoastEdgeFast(
	x: number,
	z: number,
	out: { edgeIndex: number; dist: number; signedDist: number }
): void {
	let inside = false;
	let minDistSq = Infinity;
	let bestEdge = 0;

	// Chunk AABB-pruned ray-cast parity test using flat Float64 arrays
	for (let c = 0; c < COAST_CHUNKS.length; c += 1) {
		const ch = COAST_CHUNKS[c];
		if (z < ch.minZ || z >= ch.maxZ || x >= ch.maxX) continue;
		for (let i = ch.start; i < ch.end; i += 1) {
			const az = COAST_AZ[i];
			const bz = COAST_BZ[i];
			if ((az > z) !== (bz > z)) {
				const ax = COAST_AX[i];
				const bx = COAST_BX[i];
				if (x < ((bx - ax) * (z - az)) / (bz - az + 1e-12) + ax) {
					inside = !inside;
				}
			}
		}
	}

	// Chunk AABB-pruned exact squared distance test
	for (let c = 0; c < COAST_CHUNKS.length; c += 1) {
		const ch = COAST_CHUNKS[c];
		const dx = x < ch.minX ? ch.minX - x : x > ch.maxX ? x - ch.maxX : 0;
		const dz = z < ch.minZ ? ch.minZ - z : z > ch.maxZ ? z - ch.maxZ : 0;
		if (dx * dx + dz * dz >= minDistSq) continue;

		for (let i = ch.start; i < ch.end; i += 1) {
			const ax = COAST_AX[i];
			const az = COAST_AZ[i];
			const inv = COAST_INV_LENSQ[i];
			let dSq: number;
			if (inv === 0) {
				const ex = x - ax;
				const ez = z - az;
				dSq = ex * ex + ez * ez;
			} else {
				const abx = COAST_ABX[i];
				const abz = COAST_ABZ[i];
				let t = ((x - ax) * abx + (z - az) * abz) * inv;
				if (t < 0) t = 0;
				else if (t > 1) t = 1;
				const ex = x - (ax + abx * t);
				const ez = z - (az + abz * t);
				dSq = ex * ex + ez * ez;
			}
			if (dSq < minDistSq) {
				minDistSq = dSq;
				bestEdge = i;
			}
		}
	}

	const dist = Math.sqrt(minDistSq);
	out.edgeIndex = bestEdge;
	out.dist = dist;
	out.signedDist = inside ? -dist : dist;
}

/** Fast exact signed distance to EXACT_OUTER_COAST_XZ (negative = land, positive = water). */
export function signedDistanceToCoastFast(x: number, z: number): number {
	const tmp = { edgeIndex: 0, dist: 0, signedDist: 0 };
	nearestCoastEdgeFast(x, z, tmp);
	return tmp.signedDist;
}

