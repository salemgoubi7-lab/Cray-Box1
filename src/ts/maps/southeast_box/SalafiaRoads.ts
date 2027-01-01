import * as THREE from 'three';
import {
	SALAFIA_CURB_HEIGHT,
	SALAFIA_CURB_WIDTH,
	SALAFIA_ROAD_SURFACE_Y,
	ScaledSalafiaRoad,
} from '../../../data/salafiaRoadsData';
import { RadarMapData } from '../../ui/RadarMapLogic';
import {
	ElevatedRoadPolyline,
	ROAD_ASPHALT_OFFSET,
} from '../../../world/TerrainElevation';
import {
	getSharedAsphaltNormalMap,
	getSharedAsphaltRoughnessMap,
} from '../../materials/MaterialFactory';

/** 3D trapezoidal embankment skirt plunging downward from road deck into terrain on slopes. */
export const ROAD_SKIRT_DEPTH = 3.0;
export const ROAD_SKIRT_FLARE = 1.6;

export interface BuiltSalafiaRoads {
	group: THREE.Group;
	asphaltMesh: THREE.Mesh | null;
	curbMesh: THREE.Mesh | null;
	embankmentMesh: THREE.Mesh | null;
	geometries: THREE.BufferGeometry[];
	materials: THREE.Material[];
	textures: THREE.Texture[];
	roadCount: number;
	totalLengthMeters: number;
	keptCurbChunks: number;
	skippedCurbChunks: number;
	embankmentSegments: number;
}

/**
 * Sample a road centerline using Three.js CatmullRomCurve3 (centripetal, no overshoot)
 * whenever the road specifies curveRadius > 0 and has 3+ points.
 */
export function sampleSmoothedRoadPoints(road: ScaledSalafiaRoad): { x: number; z: number }[] {
	if (!road.curveRadius || road.curveRadius <= 0 || road.points.length < 3) {
		return road.points.map((p) => ({ x: p.x, z: p.z }));
	}

	const vecs = road.points.map((p) => new THREE.Vector3(p.x, 0, p.z));
	const curve = new THREE.CatmullRomCurve3(vecs, road.closed, 'centripetal', 0.5);
	const length = curve.getLength();
	const segments = Math.min(420, Math.max(road.points.length * 6, Math.ceil(length / 18)));
	const sampled = curve.getPoints(segments);
	return sampled.map((v) => ({ x: v.x, z: v.z }));
}

/**
 * Lightweight, Three.js 0.113.0-safe non-indexed BufferGeometry merger
 * (keeps ALL asphalt in 1 draw call and ALL concrete curbs in 1 draw call).
 */
export function mergeBufferGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
	if (geos.length === 0) return null;
	const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));

	let totalVerts = 0;
	for (const g of nonIndexed) {
		const pos = g.getAttribute('position');
		if (!pos) continue;
		totalVerts += pos.count;
	}
	if (totalVerts === 0) return null;

	const posArr = new Float32Array(totalVerts * 3);
	const normArr = new Float32Array(totalVerts * 3);
	const uvArr = new Float32Array(totalVerts * 2);

	let offset3 = 0;
	let offset2 = 0;
	for (const g of nonIndexed) {
		const pos = g.getAttribute('position') as THREE.BufferAttribute | undefined;
		if (!pos) continue;
		const count = pos.count;
		posArr.set(pos.array as Float32Array, offset3);

		const norm = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
		if (norm && norm.count === count) {
			normArr.set(norm.array as Float32Array, offset3);
		} else {
			for (let k = 0; k < count; k += 1) normArr[offset3 + k * 3 + 1] = 1;
		}

		const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
		if (uv && uv.count === count) {
			uvArr.set(uv.array as Float32Array, offset2);
		}

		offset3 += count * 3;
		offset2 += count * 2;
	}

	const merged = new THREE.BufferGeometry();
	merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
	merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
	merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
	merged.computeBoundingSphere();

	for (let i = 0; i < nonIndexed.length; i += 1) {
		if (nonIndexed[i] !== geos[i]) nonIndexed[i].dispose();
	}
	return merged;
}

function pushQuad(
	pos: number[],
	norm: number[],
	uv: number[],
	a: [number, number, number, number, number],
	b: [number, number, number, number, number],
	c: [number, number, number, number, number],
	d: [number, number, number, number, number],
	nx: number,
	ny: number,
	nz: number
): void {
	const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
	const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
	const fnx = uy * vz - uz * vy;
	const fny = uz * vx - ux * vz;
	const fnz = ux * vy - uy * vx;
	const flip = fnx * nx + fny * ny + fnz * nz < 0;

	const tri = flip ? [a, d, b, b, d, c] : [a, b, d, b, c, d];
	for (const pt of tri) {
		pos.push(pt[0], pt[1], pt[2]);
		norm.push(nx, ny, nz);
		uv.push(pt[3], pt[4]);
	}
}

/**
 * Compute smooth mitered right-hand normals along a polyline so curved asphalt
 * ribbons and raised concrete curbs join seamlessly with zero gaps.
 */
function computeRibbonNormals(pts: readonly { x: number; z: number }[]): { rx: number; rz: number }[] {
	const n = pts.length;
	const segNormals: { rx: number; rz: number }[] = [];
	for (let i = 0; i < n - 1; i += 1) {
		const dx = pts[i + 1].x - pts[i].x;
		const dz = pts[i + 1].z - pts[i].z;
		const len = Math.hypot(dx, dz) || 1;
		segNormals.push({ rx: dz / len, rz: -dx / len });
	}

	const out: { rx: number; rz: number }[] = new Array(n);
	out[0] = segNormals[0];
	out[n - 1] = segNormals[n - 2];
	for (let i = 1; i < n - 1; i += 1) {
		const a = segNormals[i - 1];
		const b = segNormals[i];
		const mx = a.rx + b.rx;
		const mz = a.rz + b.rz;
		const ml = Math.hypot(mx, mz);
		if (ml < 1e-4) {
			out[i] = b;
		} else {
			const nx = mx / ml;
			const nz = mz / ml;
			// Clamp miter ratio to prevent sharp hairpin spikes
			const dot = Math.max(0.55, nx * b.rx + nz * b.rz);
			const miter = Math.min(1.65, 1.0 / dot);
			out[i] = { rx: nx * miter, rz: nz * miter };
		}
	}
	return out;
}

interface PolySegment {
	roadIndex: number;
	segIndex: number;
	halfW: number;
	ax: number;
	az: number;
	bx: number;
	bz: number;
	dx: number;
	dz: number;
	lenSq: number;
}

export interface RoadPolyline {
	index: number;
	road: ScaledSalafiaRoad;
	pts: { x: number; y?: number; z: number }[];
	normals: { rx: number; rz: number }[];
	halfW: number;
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	segments: PolySegment[];
}

const MAX_CURB_CHUNK_LEN = 12.0;
const INTERSECTION_CURB_MARGIN = 1.6;
const CURB_HASH_CELL = 40.0;

interface SegmentSpatialHash {
	minX: number;
	minZ: number;
	dimX: number;
	dimZ: number;
	buckets: PolySegment[][];
}

function buildSegmentSpatialHash(allPolys: readonly RoadPolyline[]): SegmentSpatialHash {
	let minX = Infinity;
	let maxX = -Infinity;
	let minZ = Infinity;
	let maxZ = -Infinity;
	for (const p of allPolys) {
		if (p.minX < minX) minX = p.minX;
		if (p.maxX > maxX) maxX = p.maxX;
		if (p.minZ < minZ) minZ = p.minZ;
		if (p.maxZ > maxZ) maxZ = p.maxZ;
	}
	if (!Number.isFinite(minX)) {
		return { minX: 0, minZ: 0, dimX: 1, dimZ: 1, buckets: [[]] };
	}
	minX -= CURB_HASH_CELL;
	minZ -= CURB_HASH_CELL;
	const dimX = Math.max(1, Math.ceil((maxX - minX + CURB_HASH_CELL) / CURB_HASH_CELL));
	const dimZ = Math.max(1, Math.ceil((maxZ - minZ + CURB_HASH_CELL) / CURB_HASH_CELL));
	const buckets: PolySegment[][] = new Array(dimX * dimZ);

	for (const poly of allPolys) {
		const pad = poly.halfW + INTERSECTION_CURB_MARGIN + 2.0;
		for (const seg of poly.segments) {
			const c0x = Math.max(0, Math.min(dimX - 1, Math.floor((Math.min(seg.ax, seg.bx) - pad - minX) / CURB_HASH_CELL)));
			const c1x = Math.max(0, Math.min(dimX - 1, Math.floor((Math.max(seg.ax, seg.bx) + pad - minX) / CURB_HASH_CELL)));
			const c0z = Math.max(0, Math.min(dimZ - 1, Math.floor((Math.min(seg.az, seg.bz) - pad - minZ) / CURB_HASH_CELL)));
			const c1z = Math.max(0, Math.min(dimZ - 1, Math.floor((Math.max(seg.az, seg.bz) + pad - minZ) / CURB_HASH_CELL)));
			for (let cz = c0z; cz <= c1z; cz += 1) {
				for (let cx = c0x; cx <= c1x; cx += 1) {
					const bi = cz * dimX + cx;
					let b = buckets[bi];
					if (!b) { b = []; buckets[bi] = b; }
					b.push(seg);
				}
			}
		}
	}
	return { minX, minZ, dimX, dimZ, buckets };
}

function distSqPointToSegment(px: number, pz: number, seg: PolySegment): number {
	if (seg.lenSq < 1e-6) {
		const dx = px - seg.ax;
		const dz = pz - seg.az;
		return dx * dx + dz * dz;
	}
	let t = ((px - seg.ax) * seg.dx + (pz - seg.az) * seg.dz) / seg.lenSq;
	if (t < 0) t = 0;
	else if (t > 1) t = 1;
	const cx = seg.ax + t * seg.dx;
	const cz = seg.az + t * seg.dz;
	const dx = px - cx;
	const dz = pz - cz;
	return dx * dx + dz * dz;
}

export function prepareRoadPolylines(
	roads: readonly ScaledSalafiaRoad[],
	elevatedRoads?: readonly ElevatedRoadPolyline[]
): RoadPolyline[] {
	return roads.map((road, index) => {
		const elev = elevatedRoads && elevatedRoads[index];
		const pts: { x: number; y?: number; z: number }[] = elev
			? elev.points
			: (() => {
				const basePts = sampleSmoothedRoadPoints(road);
				return road.closed ? [...basePts, basePts[0]] : basePts;
			})();
		const normals = computeRibbonNormals(pts);
		const halfW = road.width * 0.5;
		const pad = halfW + SALAFIA_CURB_WIDTH + INTERSECTION_CURB_MARGIN + 2.0;

		let minX = Infinity;
		let maxX = -Infinity;
		let minZ = Infinity;
		let maxZ = -Infinity;
		const segments: PolySegment[] = [];

		for (let i = 0; i < pts.length; i += 1) {
			const p = pts[i];
			if (p.x < minX) minX = p.x;
			if (p.x > maxX) maxX = p.x;
			if (p.z < minZ) minZ = p.z;
			if (p.z > maxZ) maxZ = p.z;
			if (i < pts.length - 1) {
				const q = pts[i + 1];
				const dx = q.x - p.x;
				const dz = q.z - p.z;
				segments.push({
					roadIndex: index,
					segIndex: i,
					halfW,
					ax: p.x,
					az: p.z,
					bx: q.x,
					bz: q.z,
					dx,
					dz,
					lenSq: dx * dx + dz * dz,
				});
			}
		}

		return {
			index,
			road,
			pts,
			normals,
			halfW,
			minX: minX - pad,
			maxX: maxX + pad,
			minZ: minZ - pad,
			maxZ: maxZ + pad,
			segments,
		};
	});
}

function isPointInsideIntersectionHashed(
	px: number,
	pz: number,
	ownerIndex: number,
	ownerSegIndex: number,
	ownerClosed: boolean,
	ownerSegCount: number,
	hash: SegmentSpatialHash,
	clearanceMargin: number = INTERSECTION_CURB_MARGIN
): boolean {
	const cx = Math.floor((px - hash.minX) / CURB_HASH_CELL);
	const cz = Math.floor((pz - hash.minZ) / CURB_HASH_CELL);
	if (cx < 0 || cx >= hash.dimX || cz < 0 || cz >= hash.dimZ) return false;
	const list = hash.buckets[cz * hash.dimX + cx];
	if (!list) return false;
	for (let k = 0; k < list.length; k += 1) {
		const seg = list[k];
		if (seg.roadIndex === ownerIndex) {
			const diff = Math.abs(seg.segIndex - ownerSegIndex);
			// Ignore neighboring segments along the same road polyline (~48u window at 12u step)
			const skipSpan = ownerSegCount > 60 ? 4 : 2;
			if (diff <= skipSpan) continue;
			if (ownerClosed && diff >= ownerSegCount - skipSpan) continue;
		}
		const thresh = seg.halfW + clearanceMargin;
		if (distSqPointToSegment(px, pz, seg) <= thresh * thresh) {
			return true;
		}
	}
	return false;
}

/**
 * Returns true if (px, pz) sits inside or too close to any other road's carriageway
 * (or a non-adjacent segment of the same road), so curbs are removed across intersections.
 */
export function isPointInsideIntersectionZone(
	px: number,
	pz: number,
	ownerIndex: number,
	ownerSegIndex: number,
	allPolys: readonly RoadPolyline[],
	clearanceMargin: number = INTERSECTION_CURB_MARGIN
): boolean {
	for (let r = 0; r < allPolys.length; r += 1) {
		const other = allPolys[r];
		const isSelf = other.index === ownerIndex;
		const thresh = other.halfW + clearanceMargin;
		if (px < other.minX - thresh || px > other.maxX + thresh || pz < other.minZ - thresh || pz > other.maxZ + thresh) {
			continue;
		}
		const threshSq = thresh * thresh;
		const segs = other.segments;
		for (let s = 0; s < segs.length; s += 1) {
			if (isSelf) {
				const diff = Math.abs(s - ownerSegIndex);
				if (diff <= 4) continue;
				if (other.road.closed && diff >= segs.length - 4) continue;
			}
			if (distSqPointToSegment(px, pz, segs[s]) <= threshSq) {
				return true;
			}
		}
	}
	return false;
}

function buildRoadRibbonGeometries(
	poly: RoadPolyline,
	segHash: SegmentSpatialHash
): {
	asphalt: THREE.BufferGeometry;
	curb: THREE.BufferGeometry;
	length: number;
	keptCurbChunks: number;
	skippedCurbChunks: number;
} {
	const { road, pts, normals, halfW } = poly;
	const cw = SALAFIA_CURB_WIDTH;
	const isAve = road.type === 'avenue' || road.type === 'highway';
	const aveOffset = isAve ? 0.008 : 0.0;
	const curbBaseDrop = 0.08; // Seats flush into raised road deck edge

	// Beveled curb profile offsets from road edge (0 -> cw = 1.4u)
	const bevelInEnd = cw * 0.25; // 0.35u gentle slope up from asphalt
	const bevelOutStart = cw * 0.78; // 0.74u flat top, 0.31u gentle slope down

	// UV atlas halves:
	//   [0.01, 0.49] => 14u city street (dashed white lane divider + weathered edges)
	//   [0.51, 0.99] => 20u main avenue (double-yellow centerline + dashed white lane dividers)
	const uMin = isAve ? 0.505 : 0.005;
	const uMax = isAve ? 0.995 : 0.495;
	const vScale = isAve ? 24.0 : 18.0;

	const aPos: number[] = [];
	const aNorm: number[] = [];
	const aUv: number[] = [];

	const cPos: number[] = [];
	const cNorm: number[] = [];
	const cUv: number[] = [];

	let keptCurbChunks = 0;
	let skippedCurbChunks = 0;
	let accLen = 0;
	const segCount = pts.length - 1;

	for (let i = 0; i < segCount; i += 1) {
		const p0 = pts[i];
		const p1 = pts[i + 1];
		const n0 = normals[i];
		const n1 = normals[i + 1];
		const dx = p1.x - p0.x;
		const dz = p1.z - p0.z;
		const segLen = Math.hypot(dx, dz);
		if (segLen < 0.05) continue;

		// Conformed road surface height: Y = smoothedH + 0.04 (plus micro-layer for avenues)
		const y0Road = (p0.y !== undefined ? p0.y + ROAD_ASPHALT_OFFSET : SALAFIA_ROAD_SURFACE_Y) + aveOffset;
		const y1Road = (p1.y !== undefined ? p1.y + ROAD_ASPHALT_OFFSET : SALAFIA_ROAD_SURFACE_Y) + aveOffset;
		const dy = y1Road - y0Road;
		const slopeLen = Math.hypot(segLen, dy) || 1;
		// Accurate upward surface normal for sloped hill roads
		const tx = dx / slopeLen;
		const tz = dz / slopeLen;
		const ty = dy / slopeLen;
		const rnx0 = (n0.rx + n1.rx) * 0.5;
		const rnz0 = (n0.rz + n1.rz) * 0.5;
		const rnl = Math.hypot(rnx0, rnz0) || 1;
		const rx = rnx0 / rnl;
		const rz = rnz0 / rnl;
		let snx = -ty * (tx * slopeLen / segLen);
		let sny = segLen / slopeLen;
		let snz = -ty * (tz * slopeLen / segLen);
		const snl = Math.hypot(snx, sny, snz) || 1;
		snx /= snl; sny /= snl; snz /= snl;

		const v0 = accLen / vScale;
		const v1 = (accLen + slopeLen) / vScale;
		accLen += segLen;

		// Near intersections, subdivide the asphalt deck into fine slices and replace
		// painted lines inside overlapping carriageways with clean unmarked charcoal asphalt
		// (eliminates diagonal black triangles slicing across double-yellow center lines).
		const midX = (p0.x + p1.x) * 0.5;
		const midZ = (p0.z + p1.z) * 0.5;
		const touchesIntersection =
			isPointInsideIntersectionHashed(midX, midZ, poly.index, i, road.closed, segCount, segHash, halfW + 2.5) ||
			isPointInsideIntersectionHashed(p0.x, p0.z, poly.index, i, road.closed, segCount, segHash, halfW + 1.5) ||
			isPointInsideIntersectionHashed(p1.x, p1.z, poly.index, i, road.closed, segCount, segHash, halfW + 1.5);

		if (!touchesIntersection) {
			// Fast path: untouched straight/curved road segment stays 1 single quad (80+ FPS)
			pushQuad(
				aPos, aNorm, aUv,
				[p0.x - n0.rx * halfW, y0Road, p0.z - n0.rz * halfW, uMin, v0],
				[p0.x + n0.rx * halfW, y0Road, p0.z + n0.rz * halfW, uMax, v0],
				[p1.x + n1.rx * halfW, y1Road, p1.z + n1.rz * halfW, uMax, v1],
				[p1.x - n1.rx * halfW, y1Road, p1.z - n1.rz * halfW, uMin, v1],
				snx, sny, snz
			);
		} else {
			// Unmarked asphalt strip inside the left half of the atlas (zero white/yellow stripes)
			const uCleanMin = 0.06;
			const uCleanMax = 0.22;
			// Deterministic tiny layer offset prevents Z-fighting when two clean junction patches overlap
			const junctionLift = 0.014 + (poly.index % 9) * 0.0007;
			const subCount = Math.max(1, Math.ceil(segLen / 3.5));
			for (let s = 0; s < subCount; s += 1) {
				const st0 = s / subCount;
				const st1 = (s + 1) / subCount;
				const stm = (st0 + st1) * 0.5;

				const sx0 = p0.x + dx * st0;
				const sz0 = p0.z + dz * st0;
				const sx1 = p0.x + dx * st1;
				const sz1 = p0.z + dz * st1;
				const smx = p0.x + dx * stm;
				const smz = p0.z + dz * stm;

				const sn0x = n0.rx + (n1.rx - n0.rx) * st0;
				const sn0z = n0.rz + (n1.rz - n0.rz) * st0;
				const sn1x = n0.rx + (n1.rx - n0.rx) * st1;
				const sn1z = n0.rz + (n1.rz - n0.rz) * st1;

				const sv0 = v0 + (v1 - v0) * st0;
				const sv1 = v0 + (v1 - v0) * st1;

				// Only mask slices whose center sits inside another road's carriageway
				const insideOther =
					isPointInsideIntersectionHashed(smx, smz, poly.index, i, road.closed, segCount, segHash, 0.35) ||
					isPointInsideIntersectionHashed(smx - rx * halfW * 0.45, smz - rz * halfW * 0.45, poly.index, i, road.closed, segCount, segHash, 0.2) ||
					isPointInsideIntersectionHashed(smx + rx * halfW * 0.45, smz + rz * halfW * 0.45, poly.index, i, road.closed, segCount, segHash, 0.2);

				const sy0 = y0Road + dy * st0 + (insideOther ? junctionLift : 0);
				const sy1 = y0Road + dy * st1 + (insideOther ? junctionLift : 0);
				const suMin = insideOther ? uCleanMin : uMin;
				const suMax = insideOther ? uCleanMax : uMax;

				pushQuad(
					aPos, aNorm, aUv,
					[sx0 - sn0x * halfW, sy0, sz0 - sn0z * halfW, suMin, sv0],
					[sx0 + sn0x * halfW, sy0, sz0 + sn0z * halfW, suMax, sv0],
					[sx1 + sn1x * halfW, sy1, sz1 + sn1z * halfW, suMax, sv1],
					[sx1 - sn1x * halfW, sy1, sz1 - sn1z * halfW, suMin, sv1],
					snx, sny, snz
				);
			}
		}

		// Subdivide only long spans (> 7u); already-dense 4u elevated segments use 1 chunk
		const chunkCount = Math.max(1, Math.ceil(segLen / MAX_CURB_CHUNK_LEN));
		for (let c = 0; c < chunkCount; c += 1) {
			const t0 = c / chunkCount;
			const t1 = (c + 1) / chunkCount;
			const tm = (t0 + t1) * 0.5;

			const cp0x = p0.x + dx * t0;
			const cp0z = p0.z + dz * t0;
			const cp1x = p0.x + dx * t1;
			const cp1z = p0.z + dz * t1;
			const cpmx = p0.x + dx * tm;
			const cpmz = p0.z + dz * tm;

			const cy0Road = y0Road + dy * t0;
			const cy1Road = y0Road + dy * t1;
			const cy0Top = cy0Road + SALAFIA_CURB_HEIGHT;
			const cy1Top = cy1Road + SALAFIA_CURB_HEIGHT;
			const cy0Base = cy0Road - curbBaseDrop;
			const cy1Base = cy1Road - curbBaseDrop;

			const cn0x = n0.rx + (n1.rx - n0.rx) * t0;
			const cn0z = n0.rz + (n1.rz - n0.rz) * t0;
			const cn1x = n0.rx + (n1.rx - n0.rx) * t1;
			const cn1z = n0.rz + (n1.rz - n0.rz) * t1;

			const cv0 = v0 + (v1 - v0) * t0;
			const cv1 = v0 + (v1 - v0) * t1;

			for (const side of [-1, 1] as const) {
				const dMid = side * (halfW + cw * 0.5);
				const dIn = side * (halfW + 0.05);
				const dOut = side * (halfW + cw);

				// O(1) spatial hash check removes curbs cleanly across every intersection & T-junction
				const blocked =
					isPointInsideIntersectionHashed(cpmx + rx * dMid, cpmz + rz * dMid, poly.index, i, road.closed, segCount, segHash) ||
					isPointInsideIntersectionHashed(cpmx + rx * dIn, cpmz + rz * dIn, poly.index, i, road.closed, segCount, segHash) ||
					isPointInsideIntersectionHashed(cpmx + rx * dOut, cpmz + rz * dOut, poly.index, i, road.closed, segCount, segHash) ||
					isPointInsideIntersectionHashed(cp0x + cn0x * dMid, cp0z + cn0z * dMid, poly.index, i, road.closed, segCount, segHash) ||
					isPointInsideIntersectionHashed(cp1x + cn1x * dMid, cp1z + cn1z * dMid, poly.index, i, road.closed, segCount, segHash);

				if (blocked) {
					skippedCurbChunks += 1;
					continue;
				}
				keptCurbChunks += 1;

				// 4-point low beveled curb cross-section (0.08 units tall, zero physics collision box)
				const off0 = side * halfW;
				const off1 = side * (halfW + bevelInEnd);
				const off2 = side * (halfW + bevelOutStart);
				const off3 = side * (halfW + cw);

				const p00x = cp0x + cn0x * off0, p00z = cp0z + cn0z * off0;
				const p10x = cp1x + cn1x * off0, p10z = cp1z + cn1z * off0;

				const p01x = cp0x + cn0x * off1, p01z = cp0z + cn0z * off1;
				const p11x = cp1x + cn1x * off1, p11z = cp1z + cn1z * off1;

				const p02x = cp0x + cn0x * off2, p02z = cp0z + cn0z * off2;
				const p12x = cp1x + cn1x * off2, p12z = cp1z + cn1z * off2;

				const p03x = cp0x + cn0x * off3, p03z = cp0z + cn0z * off3;
				const p13x = cp1x + cn1x * off3, p13z = cp1z + cn1z * off3;

				// Inner gentle beveled ramp facing road
				pushQuad(
					cPos, cNorm, cUv,
					[p00x, cy0Base, p00z, 0.0, cv0],
					[p01x, cy0Top, p01z, 0.25, cv0],
					[p11x, cy1Top, p11z, 0.25, cv1],
					[p10x, cy1Base, p10z, 0.0, cv1],
					-rx * side * 0.28, 0.96, -rz * side * 0.28
				);
				// Flat top of curb following road slope
				pushQuad(
					cPos, cNorm, cUv,
					[p01x, cy0Top, p01z, 0.25, cv0],
					[p02x, cy0Top, p02z, 0.78, cv0],
					[p12x, cy1Top, p12z, 0.78, cv1],
					[p11x, cy1Top, p11z, 0.25, cv1],
					snx, sny, snz
				);
				// Outer gentle beveled ramp facing grass
				pushQuad(
					cPos, cNorm, cUv,
					[p02x, cy0Top, p02z, 0.78, cv0],
					[p03x, cy0Base, p03z, 1.0, cv0],
					[p13x, cy1Base, p13z, 1.0, cv1],
					[p12x, cy1Top, p12z, 0.78, cv1],
					rx * side * 0.32, 0.95, rz * side * 0.32
				);
			}
		}
	}

	const asphalt = new THREE.BufferGeometry();
	asphalt.setAttribute('position', new THREE.Float32BufferAttribute(aPos, 3));
	asphalt.setAttribute('normal', new THREE.Float32BufferAttribute(aNorm, 3));
	asphalt.setAttribute('uv', new THREE.Float32BufferAttribute(aUv, 2));

	const curb = new THREE.BufferGeometry();
	curb.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
	curb.setAttribute('normal', new THREE.Float32BufferAttribute(cNorm, 3));
	curb.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));

	return { asphalt, curb, length: accLen, keptCurbChunks, skippedCurbChunks };
}

/**
 * Compute intersection-clipped curb chunk counts purely in JS (useful for unit tests
 * without needing a DOM canvas).
 */
export function computeIntersectionCurbStats(
	roads: readonly ScaledSalafiaRoad[]
): { keptCurbChunks: number; skippedCurbChunks: number; roadCount: number } {
	const allPolys = prepareRoadPolylines(roads);
	let keptCurbChunks = 0;
	let skippedCurbChunks = 0;
	for (const poly of allPolys) {
		const { pts, normals, halfW } = poly;
		const cw = SALAFIA_CURB_WIDTH;
		for (let i = 0; i < pts.length - 1; i += 1) {
			const p0 = pts[i];
			const p1 = pts[i + 1];
			const n0 = normals[i];
			const n1 = normals[i + 1];
			const segLen = Math.hypot(p1.x - p0.x, p1.z - p0.z);
			if (segLen < 0.05) continue;
			const chunkCount = Math.max(1, Math.ceil(segLen / MAX_CURB_CHUNK_LEN));
			for (let c = 0; c < chunkCount; c += 1) {
				const t0 = c / chunkCount;
				const t1 = (c + 1) / chunkCount;
				const tm = (t0 + t1) * 0.5;
				const cp0x = p0.x + (p1.x - p0.x) * t0;
				const cp0z = p0.z + (p1.z - p0.z) * t0;
				const cp1x = p0.x + (p1.x - p0.x) * t1;
				const cp1z = p0.z + (p1.z - p0.z) * t1;
				const cpmx = p0.x + (p1.x - p0.x) * tm;
				const cpmz = p0.z + (p1.z - p0.z) * tm;
				const cn0x = n0.rx + (n1.rx - n0.rx) * t0;
				const cn0z = n0.rz + (n1.rz - n0.rz) * t0;
				const cn1x = n0.rx + (n1.rx - n0.rx) * t1;
				const cn1z = n0.rz + (n1.rz - n0.rz) * t1;
				const cnmx = (cn0x + cn1x) * 0.5;
				const cnmz = (cn0z + cn1z) * 0.5;
				for (const side of [-1, 1] as const) {
					const dMid = side * (halfW + cw * 0.5);
					const dIn = side * (halfW + 0.05);
					const dOut = side * (halfW + cw);
					const blocked =
						isPointInsideIntersectionZone(cpmx + cnmx * dMid, cpmz + cnmz * dMid, poly.index, i, allPolys) ||
						isPointInsideIntersectionZone(cpmx + cnmx * dIn, cpmz + cnmz * dIn, poly.index, i, allPolys) ||
						isPointInsideIntersectionZone(cpmx + cnmx * dOut, cpmz + cnmz * dOut, poly.index, i, allPolys) ||
						isPointInsideIntersectionZone(cp0x + cn0x * dMid, cp0z + cn0z * dMid, poly.index, i, allPolys) ||
						isPointInsideIntersectionZone(cp1x + cn1x * dMid, cp1z + cn1z * dMid, poly.index, i, allPolys);
					if (blocked) skippedCurbChunks += 1;
					else keptCurbChunks += 1;
				}
			}
		}
	}
	return { keptCurbChunks, skippedCurbChunks, roadCount: roads.length };
}

/**
 * GTA San Andreas dark weathered asphalt atlas (512x512, 1 single texture & draw call):
 * - Left half (0..255): 14u city street — weathered dark asphalt, subtle tire wear, dashed white lane divider
 * - Right half (256..511): 20u main avenue — double-yellow centerline, dashed white lane dividers, solid edge lines
 */
function createWeatheredAsphaltAtlas(): THREE.CanvasTexture {
	const W = 512;
	const H = 512;
	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext('2d')!;

	// Base dark weathered charcoal asphalt
	const img = ctx.createImageData(W, H);
	const data = img.data;
	for (let y = 0; y < H; y += 1) {
		for (let x = 0; x < W; x += 1) {
			const i = (y * W + x) * 4;
			const localU = (x % 256) / 255;
			// Subtle worn tire track bands
			const wear =
				Math.exp(-Math.pow((localU - 0.25) * 8, 2)) +
				Math.exp(-Math.pow((localU - 0.75) * 8, 2));
			const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
			const grain = (n - Math.floor(n) - 0.5) * 16;
			const base = 44 - wear * 7 + grain;
			// Slight cool grit tint
			data[i] = Math.min(255, Math.max(20, Math.round(base)));
			data[i + 1] = Math.min(255, Math.max(22, Math.round(base + 2)));
			data[i + 2] = Math.min(255, Math.max(24, Math.round(base + 4)));
			data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);

	// Helper for weathered paint alpha
	const whiteEdge = 'rgba(232, 232, 224, 0.80)';
	const whiteDash = 'rgba(236, 236, 228, 0.86)';
	const yellowCenter = 'rgba(242, 194, 48, 0.92)';

	// --- Left half: 14-unit City Street (2 lanes) ---
	ctx.fillStyle = whiteEdge;
	ctx.fillRect(10, 0, 5, H);
	ctx.fillRect(241, 0, 5, H);
	// Dashed white center divider
	ctx.fillStyle = whiteDash;
	for (let y = 24; y < H; y += 128) {
		ctx.fillRect(126, y, 5, 68);
	}

	// --- Right half: 20-unit Main Avenue (4 lanes, double-yellow center + dashed white dividers) ---
	ctx.fillStyle = whiteEdge;
	ctx.fillRect(266, 0, 5, H);
	ctx.fillRect(497, 0, 5, H);
	// Double-yellow centerline
	ctx.fillStyle = yellowCenter;
	ctx.fillRect(378, 0, 4, H);
	ctx.fillRect(386, 0, 4, H);
	// Dashed white lane dividers on both sides of the avenue
	ctx.fillStyle = whiteDash;
	for (let y = 20; y < H; y += 128) {
		ctx.fillRect(322, y, 4, 62);
		ctx.fillRect(442, y, 4, 62);
	}

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 8;
	tex.needsUpdate = true;
	return tex;
}

function createCurbTexture(): THREE.CanvasTexture {
	const S = 128;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;
	ctx.fillStyle = '#bab6ae';
	ctx.fillRect(0, 0, S, S);
	ctx.strokeStyle = 'rgba(80, 78, 72, 0.34)';
	ctx.lineWidth = 2;
	for (let y = 0; y < S; y += 32) {
		ctx.beginPath();
		ctx.moveTo(0, y);
		ctx.lineTo(S, y);
		ctx.stroke();
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	return tex;
}

/**
 * Build merged non-indexed asphalt and low beveled concrete curb meshes
 * (1 draw call each, thick gray side skirts removed so asphalt stays crisp & clear).
 */
export function buildSalafiaRoads(
	roads: readonly ScaledSalafiaRoad[],
	csm?: { setupMaterial: (m: THREE.Material) => void } | null,
	elevatedRoads?: readonly ElevatedRoadPolyline[]
): BuiltSalafiaRoads {
	const group = new THREE.Group();
	group.name = 'SalafiaCustomRoads';

	if (roads.length === 0) {
		return {
			group,
			asphaltMesh: null,
			curbMesh: null,
			embankmentMesh: null,
			geometries: [],
			materials: [],
			textures: [],
			roadCount: 0,
			totalLengthMeters: 0,
			keptCurbChunks: 0,
			skippedCurbChunks: 0,
			embankmentSegments: 0,
		};
	}

	const allPolys = prepareRoadPolylines(roads, elevatedRoads);
	const segHash = buildSegmentSpatialHash(allPolys);
	const asphaltParts: THREE.BufferGeometry[] = [];
	const curbParts: THREE.BufferGeometry[] = [];
	let totalLen = 0;
	let keptCurbChunks = 0;
	let skippedCurbChunks = 0;

	for (const poly of allPolys) {
		const built = buildRoadRibbonGeometries(poly, segHash);
		asphaltParts.push(built.asphalt);
		curbParts.push(built.curb);
		totalLen += built.length;
		keptCurbChunks += built.keptCurbChunks;
		skippedCurbChunks += built.skippedCurbChunks;
	}

	const mergedAsphalt = mergeBufferGeometries(asphaltParts);
	const mergedCurbs = mergeBufferGeometries(curbParts);
	for (const g of asphaltParts) g.dispose();
	for (const g of curbParts) g.dispose();

	const asphaltTex = createWeatheredAsphaltAtlas();
	const asphaltNormal = getSharedAsphaltNormalMap();
	const asphaltRoughness = getSharedAsphaltRoughnessMap();
	const curbTex = createCurbTexture();
	const asphaltMat = new THREE.MeshStandardMaterial({
		name: 'SalafiaWeatheredAsphaltMat',
		map: asphaltTex,
		normalMap: asphaltNormal,
		normalScale: new THREE.Vector2(0.58, 0.58),
		roughnessMap: asphaltRoughness,
		roughness: 0.86,
		metalness: 0.06,
		side: THREE.FrontSide,
		polygonOffset: true,
		polygonOffsetFactor: -1,
		polygonOffsetUnits: -1,
	});
	const curbMat = new THREE.MeshStandardMaterial({
		name: 'SalafiaConcreteCurbMat',
		map: curbTex,
		roughness: 0.90,
		metalness: 0.02,
		side: THREE.FrontSide,
		polygonOffset: true,
		polygonOffsetFactor: -1,
		polygonOffsetUnits: -1,
	});
	if (csm) {
		csm.setupMaterial(asphaltMat);
		csm.setupMaterial(curbMat);
	}

	const geometries: THREE.BufferGeometry[] = [];
	let asphaltMesh: THREE.Mesh | null = null;
	let curbMesh: THREE.Mesh | null = null;

	if (mergedAsphalt) {
		asphaltMesh = new THREE.Mesh(mergedAsphalt, asphaltMat);
		asphaltMesh.name = 'SalafiaMergedAsphalt';
		asphaltMesh.receiveShadow = true;
		asphaltMesh.castShadow = false;
		asphaltMesh.matrixAutoUpdate = false;
		asphaltMesh.updateMatrix();
		group.add(asphaltMesh);
		geometries.push(mergedAsphalt);
	}

	if (mergedCurbs) {
		curbMesh = new THREE.Mesh(mergedCurbs, curbMat);
		curbMesh.name = 'SalafiaMergedCurbs';
		curbMesh.receiveShadow = true;
		curbMesh.castShadow = false;
		curbMesh.matrixAutoUpdate = false;
		curbMesh.updateMatrix();
		group.add(curbMesh);
		geometries.push(mergedCurbs);
	}

	return {
		group,
		asphaltMesh,
		curbMesh,
		embankmentMesh: null,
		geometries,
		materials: [asphaltMat, curbMat],
		textures: [asphaltTex, curbTex],
		roadCount: roads.length,
		totalLengthMeters: Math.round(totalLen),
		keptCurbChunks,
		skippedCurbChunks,
		embankmentSegments: 0,
	};
}

/** Convert scaled & CatmullRom-smoothed Salafia roads into RadarMapData for minimap & GPS. */
export function buildRadarOverlayFromSalafiaRoads(
	roads: readonly ScaledSalafiaRoad[]
): RadarMapData {
	return {
		coastalRingRoad: { points: [], width: 0, closed: false },
		innerGrid: roads
			.filter((r) => r.type !== 'highway')
			.map((r) => ({
				points: sampleSmoothedRoadPoints(r),
				width: r.width,
				closed: r.closed,
			})),
		elevatedHighways: roads
			.filter((r) => r.type === 'highway')
			.map((r) => ({
				sampledPoints: sampleSmoothedRoadPoints(r),
				width: r.width,
			})),
		zoningBlocks: [],
	};
}
