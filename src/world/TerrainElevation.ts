import * as THREE from 'three';
import { WorldConfig } from '../ts/config/WorldConfig';
import { ScaledSalafiaRoad } from '../data/salafiaRoadsData';
import {
	EXACT_OUTER_COAST_XZ,
	isHarborWallEdge,
	nearestCoastEdgeFast,
} from '../ts/maps/southeast_box/exactCoastline';

/** Grayscale 1024x1024 heightmap aligned 1:1 with the 3600x3600 Salafia island. */
export const SALAFIA_HEIGHTMAP_URL = 'assets/aistudio/image_ca3a45ee_69c0169c.jpg';

export const TERRAIN_GRID_RES = 128; // 128x128 grid = 16,641 verts, 32,768 tris (exact 1:1 match with Cannon.js Heightfield)
export const TERRAIN_WORLD_SIZE = 3600;
export const TERRAIN_HALF_SIZE = TERRAIN_WORLD_SIZE * 0.5; // 1800
export const TERRAIN_BASE_HEIGHTMAP_MAX = 45.0; // driveable city terrain scale
export const TERRAIN_MAX_ELEVATION = 85.0; // enlarged northern CRAYWOOD mountain peak
export const TERRAIN_SEA_LEVEL = 0.0;

/** Enlarged northern mountain overlooking Southeast BOX & the Southern Harbor (road-free zone). */
export const CRAYWOOD_MOUNTAIN_CENTER = { x: -25, z: -560 } as const;
export const CRAYWOOD_MOUNTAIN_RX = 235;
export const CRAYWOOD_MOUNTAIN_RZ_SOUTH = 175;
export const CRAYWOOD_MOUNTAIN_RZ_NORTH = 215;

/** Road spline sampling (12u = 4x fewer triangles) & raised roadbed parameters. */
export const ROAD_SAMPLE_STEP = 12.0; // every 12 units
export const ROAD_ASPHALT_OFFSET = 0.25; // maxH + 0.25 above terrain width
export const ROAD_CARVE_HALF_WIDTH_FACTOR = 0.65; // roadbed carving within road.width * 0.65
export const ROAD_SHOULDER_FALLOFF = 6.0; // 6-unit graded smoothstep shoulder into hillside

export interface ElevatedRoadPoint {
	x: number;
	y: number;
	z: number;
}

export interface ElevatedRoadPolyline {
	road: ScaledSalafiaRoad;
	points: ElevatedRoadPoint[];
	halfW: number;
}

export interface HeightmapSampler {
	width: number;
	height: number;
	luminance: Float32Array;
	sampleLuminance(worldX: number, worldZ: number): number;
	sampleBaseElevation(worldX: number, worldZ: number): number;
}

export interface SculptedTerrainResult {
	gridRes: number;
	worldSize: number;
	halfSize: number;
	/** Row-major Float32Array of length (gridRes + 1)^2, index = zi * (gridRes + 1) + xi. */
	heights: Float32Array;
	elevatedRoads: ElevatedRoadPolyline[];
	sampleHeight(worldX: number, worldZ: number): number;
	sampleRoadSurfaceHeight(worldX: number, worldZ: number): number;
	stats: {
		minHeight: number;
		maxHeight: number;
		carvedVertices: number;
		totalRoadVertices: number;
		equalizedIntersections: number;
	};
}

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
	if (edge0 === edge1) return x < edge0 ? 0 : 1;
	const t = clamp01((x - edge0) / (edge1 - edge0));
	return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

/**
 * 3x3 Gaussian smoothing kernel [1, 2, 1; 2, 4, 2; 1, 2, 1] / 16
 * eliminates 8-bit quantization micro-stepping across hills and slopes.
 */
export function applyGaussian3x3(
	src: Float32Array,
	width: number,
	height: number
): Float32Array {
	const dst = new Float32Array(width * height);
	for (let y = 0; y < height; y += 1) {
		const ym = y > 0 ? y - 1 : 0;
		const yp = y < height - 1 ? y + 1 : height - 1;
		const rowM = ym * width;
		const row0 = y * width;
		const rowP = yp * width;
		for (let x = 0; x < width; x += 1) {
			const xm = x > 0 ? x - 1 : 0;
			const xp = x < width - 1 ? x + 1 : width - 1;
			const sum =
				src[rowM + xm] + src[rowM + x] * 2 + src[rowM + xp] +
				src[row0 + xm] * 2 + src[row0 + x] * 4 + src[row0 + xp] * 2 +
				src[rowP + xm] + src[rowP + x] * 2 + src[rowP + xp];
			dst[row0 + x] = sum * (1 / 16);
		}
	}
	return dst;
}

/**
 * Construct a fast bilinear heightmap sampler from normalized grayscale luminance (0..1)
 * mapped across [-1800, +1800] on X and Z with coastline & harbor perimeter locking at Y = 0.0.
 */
export function createHeightmapSamplerFromLuminance(
	rawLuminance: Float32Array,
	width: number,
	height: number,
	applySmoothing: boolean = true
): HeightmapSampler {
	const luminance = applySmoothing
		? applyGaussian3x3(rawLuminance, width, height)
		: rawLuminance;
	const coastOut = { edgeIndex: 0, dist: 0, signedDist: 0 };

	const sampleLuminance = (worldX: number, worldZ: number): number => {
		const u = (worldX + TERRAIN_HALF_SIZE) / TERRAIN_WORLD_SIZE;
		const v = (worldZ + TERRAIN_HALF_SIZE) / TERRAIN_WORLD_SIZE;
		if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return 0;

		const fx = u * (width - 1);
		const fy = v * (height - 1);
		const x0 = Math.floor(fx);
		const y0 = Math.floor(fy);
		const x1 = x0 < width - 1 ? x0 + 1 : x0;
		const y1 = y0 < height - 1 ? y0 + 1 : y0;
		const tx = fx - x0;
		const ty = fy - y0;

		const a = luminance[y0 * width + x0];
		const b = luminance[y0 * width + x1];
		const c = luminance[y1 * width + x0];
		const d = luminance[y1 * width + x1];
		return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
	};

	const sampleBaseElevation = (worldX: number, worldZ: number): number => {
		nearestCoastEdgeFast(worldX, worldZ, coastOut);
		const d = coastOut.signedDist;
		const harbor = isHarborWallEdge(coastOut.edgeIndex);

		// Outside coastline or inside Southern Harbor basin: smoothly submerged below sea level (Y = 0.0)
		if (d >= 0) {
			if (harbor) {
				return d <= 10.0
					? lerp(TERRAIN_SEA_LEVEL, -1.5, d / 10.0)
					: lerp(-1.5, -6.5, smoothstep(10.0, 260.0, d));
			}
			if (d <= 36.0) return lerp(TERRAIN_SEA_LEVEL, -1.6, d / 36.0);
			if (d <= 120.0) return lerp(-1.6, -6.0, (d - 36.0) / 84.0);
			return lerp(-6.0, WorldConfig.SEABED_DEPTH, smoothstep(120.0, 620.0, d));
		}

		// Dry land: map luminance 0..1 -> 0..45.0 driveable city scale
		const lum = sampleLuminance(worldX, worldZ);
		let rawY = lum * TERRAIN_BASE_HEIGHTMAP_MAX;

		// Enlarged northern CRAYWOOD mountain rising cleanly to Y = 85.0 overlooking Southeast BOX
		const mx = worldX - CRAYWOOD_MOUNTAIN_CENTER.x;
		const mz = worldZ - CRAYWOOD_MOUNTAIN_CENTER.z;
		const rz = mz >= 0 ? CRAYWOOD_MOUNTAIN_RZ_SOUTH : CRAYWOOD_MOUNTAIN_RZ_NORTH;
		const effX = Math.max(0, Math.abs(mx) - 48) / (CRAYWOOD_MOUNTAIN_RX - 48);
		const effZ = mz / rz;
		const r2 = effX * effX + effZ * effZ;
		if (r2 < 1.0) {
			const r = Math.sqrt(r2);
			const profile = Math.pow(1.0 - smoothstep(0.0, 1.0, r), 0.72);
			const ridgeTarget = lerp(rawY, TERRAIN_MAX_ELEVATION, profile);
			// Multi-octave ridged crags & crevices for natural rugged mountain silhouette
			const n1 = Math.abs(noise2(worldX * 0.015, worldZ * 0.015) * 2 - 1);
			const n2 = Math.abs(noise2(worldX * 0.038 + 13.7, worldZ * 0.038 - 9.2) * 2 - 1);
			const crag = ((1.0 - n1) * 5.2 + (1.0 - n2) * 2.4 - 3.6) * (1.0 - r * 0.85);
			if (ridgeTarget + crag > rawY) {
				rawY = ridgeTarget + crag;
			}
		} else if (rawY > 14.0 && rawY < TERRAIN_BASE_HEIGHTMAP_MAX) {
			// Subtle rugged hillside variation across surrounding slopes while preserving the 45m plateau
			const hMask = smoothstep(14.0, 26.0, rawY) * (1.0 - smoothstep(38.0, 44.5, rawY));
			const ridge = 1.0 - Math.abs(noise2(worldX * 0.022 + 4.3, worldZ * 0.022 - 7.1) * 2 - 1);
			rawY = Math.min(TERRAIN_BASE_HEIGHTMAP_MAX, rawY + (ridge - 0.5) * 2.8 * hMask);
		}

		// Smoothly lock outer coastline perimeter & Southern Harbor seawall right to sea level (Y = 0.0)
		if (harbor) {
			const harborLock = smoothstep(-58.0, 0.0, d);
			rawY = lerp(rawY, TERRAIN_SEA_LEVEL, harborLock);
		} else {
			const coastLock = smoothstep(-85.0, 0.0, d);
			rawY = lerp(rawY, TERRAIN_SEA_LEVEL, coastLock);
		}

		// Keep inland dry ground from dipping unintentionally under the ocean plane
		if (d < -65.0 && rawY < 0.85) {
			rawY = 0.85;
		}
		return rawY;
	};

	return {
		width,
		height,
		luminance,
		sampleLuminance,
		sampleBaseElevation,
	};
}

/**
 * Load the attached grayscale heightmap image onto an offscreen canvas, extract
 * normalized luminance values (0..1), and apply 3x3 Gaussian smoothing.
 */
export function loadSalafiaHeightmap(
	url: string = SALAFIA_HEIGHTMAP_URL
): Promise<HeightmapSampler> {
	return new Promise<HeightmapSampler>((resolve, reject) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => {
			try {
				const w = img.naturalWidth || 1024;
				const h = img.naturalHeight || 1024;
				const canvas = document.createElement('canvas');
				canvas.width = w;
				canvas.height = h;
				const ctx = canvas.getContext('2d');
				if (!ctx) {
					reject(new Error('Failed to acquire 2D canvas context for heightmap'));
					return;
				}
				ctx.drawImage(img, 0, 0, w, h);
				const rgba = ctx.getImageData(0, 0, w, h).data;
				const lum = new Float32Array(w * h);
				for (let i = 0; i < w * h; i += 1) {
					const k = i * 4;
					lum[i] = (0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2]) / 255;
				}
				resolve(createHeightmapSamplerFromLuminance(lum, w, h, true));
			} catch (err) {
				reject(err);
			}
		};
		img.onerror = () => reject(new Error(`Failed to load heightmap image: ${url}`));
		img.src = url;
	});
}

/**
 * Densify a road's horizontal polyline so every segment is <= maxStep units (4.0m)
 * after centripetal CatmullRomCurve3 smoothing for curved roads.
 */
export function densifyRoadPolylineXZ(
	road: ScaledSalafiaRoad,
	maxStep: number = ROAD_SAMPLE_STEP
): { x: number; z: number }[] {
	if (road.points.length < 2) return road.points.map((p) => ({ x: p.x, z: p.z }));

	let basePts: { x: number; z: number }[];
	if (road.curveRadius && road.curveRadius > 0 && road.points.length >= 3) {
		const vecs = road.points.map((p) => new THREE.Vector3(p.x, 0, p.z));
		const curve = new THREE.CatmullRomCurve3(vecs, road.closed, 'centripetal', 0.5);
		const length = curve.getLength();
		const segs = Math.max(road.points.length * 4, Math.ceil(length / maxStep));
		basePts = curve.getPoints(segs).map((v) => ({ x: v.x, z: v.z }));
	} else {
		basePts = road.points.map((p) => ({ x: p.x, z: p.z }));
		if (road.closed) basePts.push({ x: road.points[0].x, z: road.points[0].z });
	}

	const dense: { x: number; z: number }[] = [basePts[0]];
	for (let i = 0; i < basePts.length - 1; i += 1) {
		const a = basePts[i];
		const b = basePts[i + 1];
		const dist = Math.hypot(b.x - a.x, b.z - a.z);
		if (dist < 1e-3) continue;
		const steps = Math.max(1, Math.ceil(dist / maxStep));
		for (let s = 1; s <= steps; s += 1) {
			const t = s / steps;
			dense.push({
				x: a.x + (b.x - a.x) * t,
				z: a.z + (b.z - a.z) * t,
			});
		}
	}
	return dense;
}

/**
 * 1D symmetric moving-average vertical smoothing pass so road grades stay gradual
 * and driveable without micro-bumps across hills and dips.
 */
function smoothRoadElevations1D(
	ys: Float32Array,
	closed: boolean,
	windowRadius: number = 5,
	passes: number = 2
): Float32Array {
	const n = ys.length;
	if (n < 3) return new Float32Array(ys);
	let curr = new Float32Array(ys);
	let next = new Float32Array(n);

	for (let pass = 0; pass < passes; pass += 1) {
		for (let i = 0; i < n; i += 1) {
			let sum = 0;
			let wSum = 0;
			for (let k = -windowRadius; k <= windowRadius; k += 1) {
				let idx = i + k;
				if (closed) {
					idx = ((idx % n) + n) % n;
				} else {
					if (idx < 0) idx = 0;
					else if (idx >= n) idx = n - 1;
				}
				const w = windowRadius + 1 - Math.abs(k); // triangular weight
				sum += curr[idx] * w;
				wSum += w;
			}
			next[i] = sum / wSum;
		}
		const tmp = curr;
		curr = next;
		next = tmp;
	}
	return curr;
}

interface IndexedRoadSeg {
	roadIdx: number;
	halfW: number;
	ax: number;
	ay: number;
	az: number;
	bx: number;
	by: number;
	bz: number;
	dx: number;
	dz: number;
	lenSq: number;
}

const SPATIAL_CELL_SIZE = 60.0;
const SPATIAL_GRID_DIM = Math.ceil(TERRAIN_WORLD_SIZE / SPATIAL_CELL_SIZE); // 60x60

function cellIndex(worldCoord: number): number {
	const c = Math.floor((worldCoord + TERRAIN_HALF_SIZE) / SPATIAL_CELL_SIZE);
	return c < 0 ? 0 : c >= SPATIAL_GRID_DIM ? SPATIAL_GRID_DIM - 1 : c;
}

/**
 * Full Road-Conforming Terrain Sculpting & Spline Elevation Pipeline:
 * 1) Subdivide every road to <= 4u, sample smoothed heightmap, smooth Y along 1D spline.
 * 2) Equalize overlapping/intersecting road elevations so crossroads sit 100% flush.
 * 3) Build the 256x256 terrain height grid locked at Y = 0.0 along coastline/harbor.
 * 4) Carve/blend terrain roadbeds to match road heights within road.width * 0.65 with
 *    a smooth 6-unit graded shoulder falloff into surrounding hillsides.
 */
export function buildElevatedRoadsAndCarveTerrain(
	sampler: HeightmapSampler,
	roads: readonly ScaledSalafiaRoad[],
	gridRes: number = TERRAIN_GRID_RES
): SculptedTerrainResult {
	// Step 1: Build dense road polylines with 1D vertically smoothed elevations
	const elevatedRoads: ElevatedRoadPolyline[] = [];
	const roadYArrays: Float32Array[] = [];
	let totalRoadVertices = 0;

	for (const road of roads) {
		const ptsXZ = densifyRoadPolylineXZ(road, ROAD_SAMPLE_STEP);
		const n = ptsXZ.length;
		const rawY = new Float32Array(n);
		for (let i = 0; i < n; i += 1) {
			const h = sampler.sampleBaseElevation(ptsXZ[i].x, ptsXZ[i].z);
			rawY[i] = Math.max(TERRAIN_SEA_LEVEL + 0.02, h);
		}
		const smoothedY = smoothRoadElevations1D(rawY, road.closed, 6, 2);
		const points: ElevatedRoadPoint[] = new Array(n);
		for (let i = 0; i < n; i += 1) {
			points[i] = { x: ptsXZ[i].x, y: smoothedY[i], z: ptsXZ[i].z };
		}
		elevatedRoads.push({ road, points, halfW: road.width * 0.5 });
		roadYArrays.push(smoothedY);
		totalRoadVertices += n;
	}

	// Step 2: Equalize road elevations at intersections so crossroads sit perfectly flush
	const intHash = new Map<number, { rIdx: number; pIdx: number; x: number; z: number }[]>();
	const INT_CELL = 24.0;
	const INT_DIM = Math.ceil(TERRAIN_WORLD_SIZE / INT_CELL);
	const intKey = (cx: number, cz: number) => cz * INT_DIM + cx;
	const toIntCell = (v: number) => {
		const c = Math.floor((v + TERRAIN_HALF_SIZE) / INT_CELL);
		return c < 0 ? 0 : c >= INT_DIM ? INT_DIM - 1 : c;
	};

	for (let rIdx = 0; rIdx < elevatedRoads.length; rIdx += 1) {
		const pts = elevatedRoads[rIdx].points;
		for (let pIdx = 0; pIdx < pts.length; pIdx += 1) {
			const p = pts[pIdx];
			const key = intKey(toIntCell(p.x), toIntCell(p.z));
			let bucket = intHash.get(key);
			if (!bucket) { bucket = []; intHash.set(key, bucket); }
			bucket.push({ rIdx, pIdx, x: p.x, z: p.z });
		}
	}

	const adjustments: { rIdx: number; pIdx: number; targetY: number }[] = [];
	const seenPairs = new Set<string>();
	intHash.forEach((bucket) => {
		if (bucket.length < 2) return;
		for (let i = 0; i < bucket.length; i += 1) {
			const a = bucket[i];
			for (let j = i + 1; j < bucket.length; j += 1) {
				const b = bucket[j];
				if (a.rIdx === b.rIdx) continue;
				const rA = elevatedRoads[a.rIdx];
				const rB = elevatedRoads[b.rIdx];
				const dist = Math.hypot(a.x - b.x, a.z - b.z);
				if (dist > Math.max(rA.halfW, rB.halfW) + 2.0) continue;
				const pairId = a.rIdx < b.rIdx ? `${a.rIdx}_${b.rIdx}_${Math.floor(a.pIdx / 2)}_${Math.floor(b.pIdx / 2)}` : `${b.rIdx}_${a.rIdx}_${Math.floor(b.pIdx / 2)}_${Math.floor(a.pIdx / 2)}`;
				if (seenPairs.has(pairId)) continue;
				seenPairs.add(pairId);

				const avgY = (rA.points[a.pIdx].y + rB.points[b.pIdx].y) * 0.5;
				adjustments.push({ rIdx: a.rIdx, pIdx: a.pIdx, targetY: avgY });
				adjustments.push({ rIdx: b.rIdx, pIdx: b.pIdx, targetY: avgY });
			}
		}
	});

	for (const adj of adjustments) {
		const pts = elevatedRoads[adj.rIdx].points;
		const delta = adj.targetY - pts[adj.pIdx].y;
		if (Math.abs(delta) < 0.02) continue;
		const radius = 2; // feather over +-24 units at 12u road sampling step
		for (let k = -radius; k <= radius; k += 1) {
			const idx = adj.pIdx + k;
			if (idx < 0 || idx >= pts.length) continue;
			const w = 1 - smoothstep(0, radius, Math.abs(k));
			pts[idx].y += delta * w;
		}
	}

	// Step 3: Build spatial hash over all dense road segments for fast O(1) roadbed carving
	const segBuckets: IndexedRoadSeg[][] = new Array(SPATIAL_GRID_DIM * SPATIAL_GRID_DIM);
	for (let rIdx = 0; rIdx < elevatedRoads.length; rIdx += 1) {
		const er = elevatedRoads[rIdx];
		const pts = er.points;
		const maxInfluence = er.road.width * ROAD_CARVE_HALF_WIDTH_FACTOR + ROAD_SHOULDER_FALLOFF;
		for (let i = 0; i < pts.length - 1; i += 1) {
			const a = pts[i];
			const b = pts[i + 1];
			const dx = b.x - a.x;
			const dz = b.z - a.z;
			const lenSq = dx * dx + dz * dz;
			if (lenSq < 1e-6) continue;
			const seg: IndexedRoadSeg = {
				roadIdx: rIdx,
				halfW: er.halfW,
				ax: a.x,
				ay: a.y,
				az: a.z,
				bx: b.x,
				by: b.y,
				bz: b.z,
				dx,
				dz,
				lenSq,
			};
			const minCx = cellIndex(Math.min(a.x, b.x) - maxInfluence);
			const maxCx = cellIndex(Math.max(a.x, b.x) + maxInfluence);
			const minCz = cellIndex(Math.min(a.z, b.z) - maxInfluence);
			const maxCz = cellIndex(Math.max(a.z, b.z) + maxInfluence);
			for (let cz = minCz; cz <= maxCz; cz += 1) {
				for (let cx = minCx; cx <= maxCx; cx += 1) {
					const bi = cz * SPATIAL_GRID_DIM + cx;
					let list = segBuckets[bi];
					if (!list) { list = []; segBuckets[bi] = list; }
					list.push(seg);
				}
			}
		}
	}

	// Step 4: Displace 256x256 terrain grid + smoothstep roadbed sub-grade flattening
	const stride = gridRes + 1;
	const heights = new Float32Array(stride * stride);
	const coastOut = { edgeIndex: 0, dist: 0, signedDist: 0 };
	let minHeight = Infinity;
	let maxHeight = -Infinity;
	let carvedVertices = 0;

	for (let zi = 0; zi <= gridRes; zi += 1) {
		const wz = -TERRAIN_HALF_SIZE + (zi / gridRes) * TERRAIN_WORLD_SIZE;
		const cz = cellIndex(wz);
		for (let xi = 0; xi <= gridRes; xi += 1) {
			const wx = -TERRAIN_HALF_SIZE + (xi / gridRes) * TERRAIN_WORLD_SIZE;
			let h = sampler.sampleBaseElevation(wx, wz);

			const cx = cellIndex(wx);
			const bucket = segBuckets[cz * SPATIAL_GRID_DIM + cx];
			if (bucket && bucket.length > 0) {
				// Track closest road segment & smooth blend across overlapping intersections
				let bestBlend = 0;
				let bestRoadY = h;
				let weightedSum = 0;
				let weightTotal = 0;
				let insideCore = false;

				for (let s = 0; s < bucket.length; s += 1) {
					const seg = bucket[s];
					let t = ((wx - seg.ax) * seg.dx + (wz - seg.az) * seg.dz) / seg.lenSq;
					if (t < 0) t = 0;
					else if (t > 1) t = 1;
					const px = seg.ax + t * seg.dx;
					const pz = seg.az + t * seg.dz;
					const dist = Math.hypot(wx - px, wz - pz);

					const coreDist = seg.halfW * 2.0 * ROAD_CARVE_HALF_WIDTH_FACTOR; // road.width * 0.65
					const outerDist = coreDist + ROAD_SHOULDER_FALLOFF; // +6.0 unit shoulder
					if (dist >= outerDist) continue;

					const roadY = seg.ay + (seg.by - seg.ay) * t;
					const blend = dist <= coreDist
						? 1.0
						: 1.0 - smoothstep(coreDist, outerDist, dist);

					if (dist <= coreDist) {
						insideCore = true;
						const w = 1.0 / (dist + 0.5);
						weightedSum += roadY * w;
						weightTotal += w;
					} else if (blend > bestBlend) {
						bestBlend = blend;
						bestRoadY = roadY;
					}
				}

				if (insideCore && weightTotal > 0) {
					h = weightedSum / weightTotal;
					carvedVertices += 1;
				} else if (bestBlend > 0) {
					h = lerp(h, bestRoadY, bestBlend);
					carvedVertices += 1;
				}
			}

			// Re-verify ocean & outer coastline lock at sea level (Y = 0.0)
			nearestCoastEdgeFast(wx, wz, coastOut);
			if (coastOut.signedDist >= 0) {
				h = Math.min(h, TERRAIN_SEA_LEVEL);
			}

			heights[zi * stride + xi] = h;
			if (h < minHeight) minHeight = h;
			if (h > maxHeight) maxHeight = h;
		}
	}

	// Exact triangle-plane height lookup matching Cannon.js Heightfield 1:1
	const sampleHeight = (worldX: number, worldZ: number): number => {
		if (!Number.isFinite(worldX) || !Number.isFinite(worldZ)) return TERRAIN_SEA_LEVEL;
		if (Math.abs(worldX) > TERRAIN_HALF_SIZE || Math.abs(worldZ) > TERRAIN_HALF_SIZE) {
			return WorldConfig.SEABED_DEPTH;
		}
		const u = clamp01((worldX + TERRAIN_HALF_SIZE) / TERRAIN_WORLD_SIZE);
		const v = clamp01((worldZ + TERRAIN_HALF_SIZE) / TERRAIN_WORLD_SIZE);
		const gx = Math.min(gridRes - 0.0001, Math.max(0, u * gridRes));
		const gz = Math.min(gridRes - 0.0001, Math.max(0, v * gridRes));
		const x0 = Math.floor(gx);
		const z0 = Math.floor(gz);
		const fx = gx - x0;
		const fz = gz - z0;
		const h00 = heights[z0 * stride + x0];
		const h10 = heights[z0 * stride + x0 + 1];
		const h01 = heights[(z0 + 1) * stride + x0];
		const h11 = heights[(z0 + 1) * stride + x0 + 1];
		if (fx <= fz) {
			return h00 + fx * (h11 - h01) + fz * (h01 - h00);
		}
		return h00 + fx * (h10 - h00) + fz * (h11 - h10);
	};

	// Step 5: Guarantee ZERO grass clipping by raising every dense 3u road vertex
	// to the MAXIMUM finalized terrain height across its full width (leftEdge, center, rightEdge).
	// SalafiaRoads.ts adds ROAD_ASPHALT_OFFSET (0.25) on top of pt.y -> deck sits at maxH + 0.25.
	for (const er of elevatedRoads) {
		const pts = er.points;
		const hw = er.halfW;
		const n = pts.length;
		if (n < 2) continue;

		// First pass: clamp each vertex >= max(leftEdge, midLeft, center, midRight, rightEdge)
		for (let i = 0; i < n; i += 1) {
			const p = pts[i];
			const pPrev = pts[i > 0 ? i - 1 : i];
			const pNext = pts[i < n - 1 ? i + 1 : i];
			const dx = pNext.x - pPrev.x;
			const dz = pNext.z - pPrev.z;
			const len = Math.hypot(dx, dz) || 1;
			const rx = dz / len;
			const rz = -dx / len;

			const hL = sampleHeight(p.x - rx * hw, p.z - rz * hw);
			const hML = sampleHeight(p.x - rx * hw * 0.5, p.z - rz * hw * 0.5);
			const hC = sampleHeight(p.x, p.z);
			const hMR = sampleHeight(p.x + rx * hw * 0.5, p.z + rz * hw * 0.5);
			const hR = sampleHeight(p.x + rx * hw, p.z + rz * hw);
			const maxCrossH = Math.max(hL, hML, hC, hMR, hR, TERRAIN_SEA_LEVEL);
			if (maxCrossH > p.y) {
				p.y = maxCrossH;
			}
		}

		// Second pass: gentle upward-only smoothing across dips so road never sinks below maxCrossH
		for (let i = 1; i < n - 1; i += 1) {
			const neighborAvg = (pts[i - 1].y + pts[i + 1].y) * 0.5;
			if (neighborAvg > pts[i].y + 0.08) {
				pts[i].y = lerp(pts[i].y, neighborAvg, 0.5);
			}
		}
	}

	// Step 5b: Post-Step-5 upward-only intersection equalization (2 passes).
	// Step 5 raises each road independently to maxCrossH across its own halfW, which can
	// push a wider avenue up to 0.4m higher than an intersecting street and create diagonal
	// black asphalt triangles slicing across double-yellow lines. Raising the lower road
	// upward-only guarantees flush crossroads (<0.01m) AND zero new grass clipping.
	const eqCell = 24.0;
	const eqDim = Math.ceil(TERRAIN_WORLD_SIZE / eqCell);
	const eqKey = (cx: number, cz: number) => cz * eqDim + cx;
	const toEqCell = (v: number) => {
		const c = Math.floor((v + TERRAIN_HALF_SIZE) / eqCell);
		return c < 0 ? 0 : c >= eqDim ? eqDim - 1 : c;
	};
	const eqHash = new Map<number, { rIdx: number; sIdx: number; halfW: number; ax: number; az: number; dx: number; dz: number; lenSq: number }[]>();
	for (let rIdx = 0; rIdx < elevatedRoads.length; rIdx += 1) {
		const er = elevatedRoads[rIdx];
		const pts = er.points;
		for (let sIdx = 0; sIdx < pts.length - 1; sIdx += 1) {
			const a = pts[sIdx];
			const b = pts[sIdx + 1];
			const dx = b.x - a.x;
			const dz = b.z - a.z;
			const lenSq = dx * dx + dz * dz;
			if (lenSq < 1e-6) continue;
			const entry = { rIdx, sIdx, halfW: er.halfW, ax: a.x, az: a.z, dx, dz, lenSq };
			const pad = er.halfW + 3.0;
			const c0x = toEqCell(Math.min(a.x, b.x) - pad);
			const c1x = toEqCell(Math.max(a.x, b.x) + pad);
			const c0z = toEqCell(Math.min(a.z, b.z) - pad);
			const c1z = toEqCell(Math.max(a.z, b.z) + pad);
			for (let cz = c0z; cz <= c1z; cz += 1) {
				for (let cx = c0x; cx <= c1x; cx += 1) {
					const k = eqKey(cx, cz);
					let bucket = eqHash.get(k);
					if (!bucket) { bucket = []; eqHash.set(k, bucket); }
					bucket.push(entry);
				}
			}
		}
	}

	for (let pass = 0; pass < 3; pass += 1) {
		const lifts: { rIdx: number; pIdx: number; targetY: number }[] = [];
		for (let rIdx = 0; rIdx < elevatedRoads.length; rIdx += 1) {
			const er = elevatedRoads[rIdx];
			const pts = er.points;
			for (let pIdx = 0; pIdx < pts.length; pIdx += 1) {
				const p = pts[pIdx];
				const bucket = eqHash.get(eqKey(toEqCell(p.x), toEqCell(p.z)));
				if (!bucket) continue;
				let maxOtherY = p.y;
				for (let i = 0; i < bucket.length; i += 1) {
					const seg = bucket[i];
					if (seg.rIdx === rIdx) continue;
					let t = ((p.x - seg.ax) * seg.dx + (p.z - seg.az) * seg.dz) / seg.lenSq;
					if (t < 0) t = 0;
					else if (t > 1) t = 1;
					const dist = Math.hypot(p.x - (seg.ax + t * seg.dx), p.z - (seg.az + t * seg.dz));
					// Within the overlap band of the crossing road (plus 1.5m shoulder blend)
					if (dist <= seg.halfW + 1.5) {
						const otherPts = elevatedRoads[seg.rIdx].points;
						const otherY = otherPts[seg.sIdx].y + (otherPts[seg.sIdx + 1].y - otherPts[seg.sIdx].y) * t;
						if (otherY > maxOtherY) maxOtherY = otherY;
					}
				}
				if (maxOtherY > p.y + 0.002) {
					lifts.push({ rIdx, pIdx, targetY: maxOtherY });
				}
			}
		}
		if (lifts.length === 0) break;
		for (let i = 0; i < lifts.length; i += 1) {
			const lift = lifts[i];
			const pts = elevatedRoads[lift.rIdx].points;
			const delta = lift.targetY - pts[lift.pIdx].y;
			if (delta <= 0) continue;
			pts[lift.pIdx].y = lift.targetY;
			// Monotonic upward feather over +-2 neighboring points so ramps into intersections stay silky smooth
			for (let k = -2; k <= 2; k += 1) {
				if (k === 0) continue;
				const idx = lift.pIdx + k;
				if (idx < 0 || idx >= pts.length) continue;
				const w = 1 - smoothstep(0, 2.5, Math.abs(k));
				const candidate = pts[idx].y + delta * w * 0.55;
				if (candidate > pts[idx].y) pts[idx].y = candidate;
			}
		}
	}

	// Final exact crossing-lock: make every intersecting pair share the exact same Y at the crossing
	for (let a = 0; a < elevatedRoads.length; a += 1) {
		const pA = elevatedRoads[a].points;
		for (let b = a + 1; b < elevatedRoads.length; b += 1) {
			const pB = elevatedRoads[b].points;
			for (let i = 0; i < pA.length - 1; i += 1) {
				const a0 = pA[i], a1 = pA[i + 1];
				const dax = a1.x - a0.x, daz = a1.z - a0.z;
				for (let j = 0; j < pB.length - 1; j += 1) {
					const b0 = pB[j], b1 = pB[j + 1];
					const dbx = b1.x - b0.x, dbz = b1.z - b0.z;
					const denom = dax * dbz - daz * dbx;
					if (Math.abs(denom) < 1e-6) continue;
					const t = ((b0.x - a0.x) * dbz - (b0.z - a0.z) * dbx) / denom;
					const u = ((b0.x - a0.x) * daz - (b0.z - a0.z) * dax) / denom;
					if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
						const yA = a0.y + (a1.y - a0.y) * t;
						const yB = b0.y + (b1.y - b0.y) * u;
						const target = Math.max(yA, yB);
						if (target > yA + 0.002) {
							const dA = target - yA;
							a0.y += dA;
							a1.y += dA;
						}
						if (target > yB + 0.002) {
							const dB = target - yB;
							b0.y += dB;
							b1.y += dB;
						}
					}
				}
			}
		}
	}

	// Step 6: Build fast O(1) spatial hash over FINALIZED post-Step-5b road surfaces
	// so physics Heightfield, player feet, and car wheels match the exact visual asphalt top.
	interface FinalRoadSeg {
		halfW: number;
		aveOffset: number;
		ax: number;
		ay: number;
		az: number;
		by: number;
		dx: number;
		dz: number;
		lenSq: number;
	}
	const roadSurfaceBuckets: FinalRoadSeg[][] = new Array(SPATIAL_GRID_DIM * SPATIAL_GRID_DIM);
	for (let rIdx = 0; rIdx < elevatedRoads.length; rIdx += 1) {
		const er = elevatedRoads[rIdx];
		const pts = er.points;
		const isAve = er.road.type === 'avenue' || er.road.type === 'highway';
		const aveOffset = isAve ? 0.008 : 0.0;
		const pad = er.halfW + 1.0;
		for (let i = 0; i < pts.length - 1; i += 1) {
			const a = pts[i];
			const b = pts[i + 1];
			const dx = b.x - a.x;
			const dz = b.z - a.z;
			const lenSq = dx * dx + dz * dz;
			if (lenSq < 1e-6) continue;
			const seg: FinalRoadSeg = {
				halfW: er.halfW,
				aveOffset,
				ax: a.x,
				ay: a.y,
				az: a.z,
				by: b.y,
				dx,
				dz,
				lenSq,
			};
			const minCx = cellIndex(Math.min(a.x, b.x) - pad);
			const maxCx = cellIndex(Math.max(a.x, b.x) + pad);
			const minCz = cellIndex(Math.min(a.z, b.z) - pad);
			const maxCz = cellIndex(Math.max(a.z, b.z) + pad);
			for (let cz = minCz; cz <= maxCz; cz += 1) {
				for (let cx = minCx; cx <= maxCx; cx += 1) {
					const bi = cz * SPATIAL_GRID_DIM + cx;
					let list = roadSurfaceBuckets[bi];
					if (!list) { list = []; roadSurfaceBuckets[bi] = list; }
					list.push(seg);
				}
			}
		}
	}

	const sampleRoadSurfaceHeight = (worldX: number, worldZ: number): number => {
		if (!Number.isFinite(worldX) || !Number.isFinite(worldZ)) return -Infinity;
		if (Math.abs(worldX) > TERRAIN_HALF_SIZE || Math.abs(worldZ) > TERRAIN_HALF_SIZE) return -Infinity;
		const bucket = roadSurfaceBuckets[cellIndex(worldZ) * SPATIAL_GRID_DIM + cellIndex(worldX)];
		if (!bucket || bucket.length === 0) return -Infinity;
		let bestY = -Infinity;
		for (let i = 0; i < bucket.length; i += 1) {
			const seg = bucket[i];
			let t = ((worldX - seg.ax) * seg.dx + (worldZ - seg.az) * seg.dz) / seg.lenSq;
			if (t < 0) t = 0;
			else if (t > 1) t = 1;
			const dist = Math.hypot(worldX - (seg.ax + t * seg.dx), worldZ - (seg.az + t * seg.dz));
			if (dist <= seg.halfW + 0.55) {
				const roadY = seg.ay + (seg.by - seg.ay) * t + ROAD_ASPHALT_OFFSET + seg.aveOffset;
				if (roadY > bestY) bestY = roadY;
			}
		}
		return bestY;
	};

	return {
		gridRes,
		worldSize: TERRAIN_WORLD_SIZE,
		halfSize: TERRAIN_HALF_SIZE,
		heights,
		elevatedRoads,
		sampleHeight,
		sampleRoadSurfaceHeight,
		stats: {
			minHeight,
			maxHeight,
			carvedVertices,
			totalRoadVertices,
			equalizedIntersections: seenPairs.size,
		},
	};
}

/** Smooth continuous hash noise for organic vertex color shading (no tiling!). */
function hash2(ix: number, iz: number): number {
	const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
	return s - Math.floor(s);
}

function noise2(x: number, z: number): number {
	const ix = Math.floor(x);
	const iz = Math.floor(z);
	const fx = x - ix;
	const fz = z - iz;
	const ux = fx * fx * (3 - 2 * fx);
	const uz = fz * fz * (3 - 2 * fz);
	const a = hash2(ix, iz);
	const b = hash2(ix + 1, iz);
	const c = hash2(ix, iz + 1);
	const d = hash2(ix + 1, iz + 1);
	return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/**
 * Build the 256x256 displaced island terrain BufferGeometry with recomputed smooth
 * vertex normals and elevation/slope-based PBR vertex color shading (coastal sand ->
 * lush grass -> highland olive -> rocky cliff slopes -> concrete harbor apron).
 */
export function buildSculptedTerrainGeometry(
	result: SculptedTerrainResult
): THREE.BufferGeometry {
	const res = result.gridRes;
	const stride = res + 1;
	const vertCount = stride * stride;
	const positions = new Float32Array(vertCount * 3);
	const uvs = new Float32Array(vertCount * 2);
	const colors = new Float32Array(vertCount * 3);
	const indices = new Uint32Array(res * res * 6);

	for (let zi = 0; zi <= res; zi += 1) {
		const wz = -result.halfSize + (zi / res) * result.worldSize;
		const v = zi / res;
		for (let xi = 0; xi <= res; xi += 1) {
			const wx = -result.halfSize + (xi / res) * result.worldSize;
			const u = xi / res;
			const idx = zi * stride + xi;
			const wy = result.heights[idx];

			positions[idx * 3] = wx;
			positions[idx * 3 + 1] = wy;
			positions[idx * 3 + 2] = wz;
			uvs[idx * 2] = u;
			uvs[idx * 2 + 1] = v;
		}
	}

	// Upward-facing CCW triangle winding matching Cannon.js Heightfield diagonal
	let k = 0;
	for (let zi = 0; zi < res; zi += 1) {
		for (let xi = 0; xi < res; xi += 1) {
			const a = zi * stride + xi;
			const b = a + 1;
			const c = a + stride;
			const d = c + 1;
			// Tri 1: A -> C -> D (fx <= fz)
			indices[k++] = a;
			indices[k++] = c;
			indices[k++] = d;
			// Tri 2: A -> D -> B (fx > fz)
			indices[k++] = a;
			indices[k++] = d;
			indices[k++] = b;
		}
	}

	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
	geo.setIndex(new THREE.BufferAttribute(indices, 1));
	geo.computeVertexNormals();

	// Rich multi-layered linear PBR palette (renderer uses sRGBEncoding + ACESFilmicToneMapping)
	const colWetSand = new THREE.Color(0x9b845e).convertSRGBToLinear();
	const colSand = new THREE.Color(0xe6c482).convertSRGBToLinear();
	const colGrass = new THREE.Color(0x527d3b).convertSRGBToLinear();
	const colLush = new THREE.Color(0x699646).convertSRGBToLinear();
	const colDryGrass = new THREE.Color(0x8c8749).convertSRGBToLinear();
	const colDirt = new THREE.Color(0x8b6c4c).convertSRGBToLinear();
	const colSandstone = new THREE.Color(0x99795c).convertSRGBToLinear();
	const colCliffRock = new THREE.Color(0x5b5550).convertSRGBToLinear();
	const colSlatePeak = new THREE.Color(0xa69e92).convertSRGBToLinear();
	const colConcrete = new THREE.Color(0x9c9a94).convertSRGBToLinear();
	const tmpColor = new THREE.Color();

	const normals = geo.getAttribute('normal') as THREE.BufferAttribute;
	const coastOut = { edgeIndex: 0, dist: 0, signedDist: 0 };

	for (let i = 0; i < vertCount; i += 1) {
		const wx = positions[i * 3];
		const wy = positions[i * 3 + 1];
		const wz = positions[i * 3 + 2];
		const ny = normals.getY(i);

		const nMacro = noise2(wx * 0.0042, wz * 0.0042);
		const nMid = noise2(wx * 0.015, wz * 0.015);
		const nFine = noise2(wx * 0.042 + 7.1, wz * 0.042 - 3.4);
		const shadeVar = 0.84 + (nMacro * 0.45 + nMid * 0.35 + nFine * 0.20) * 0.30;

		nearestCoastEdgeFast(wx, wz, coastOut);
		const d = coastOut.signedDist;
		const harbor = isHarborWallEdge(coastOut.edgeIndex);

		// Base lush meadow grass with organic dry-grass patches
		tmpColor.copy(colGrass).lerp(colLush, smoothstep(0.30, 0.72, nMacro));
		tmpColor.lerp(colDryGrass, smoothstep(0.55, 0.88, nMid) * smoothstep(10.0, 28.0, wy) * 0.65);

		// Subtle dirt paths / dry earth transitions on mid-elevation foothills
		const dirtBand = smoothstep(0.52, 0.78, nFine) * smoothstep(18.0, 42.0, wy) * (1.0 - smoothstep(52.0, 70.0, wy));
		tmpColor.lerp(colDirt, dirtBand * 0.52);

		// Coastal golden sand along non-harbor beaches
		if (!harbor) {
			const sandByDist = smoothstep(-130.0 + (nMacro - 0.5) * 40.0, -18.0, d);
			const sandByHeight = 1.0 - smoothstep(2.5, 9.0, wy);
			const sandFactor = Math.max(sandByDist * 0.95, sandByHeight * smoothstep(-260.0, -35.0, d) * 0.62);
			tmpColor.lerp(colSand, sandFactor);
		} else {
			// Engineered concrete quay apron inside Southern Harbor
			const apron = 1.0 - smoothstep(28.0, 120.0, Math.abs(d));
			tmpColor.lerp(colConcrete, apron * 0.88);
		}

		// Wet submerged sand under turquoise shallow water
		if (wy < 1.2) {
			const wetFactor = 1.0 - smoothstep(-3.0, 1.2, wy);
			tmpColor.lerp(colWetSand, wetFactor * 0.82);
		}

		// Stratified sandstone & rugged dark cliff stone on steep slopes and CRAYWOOD mountain
		const slopeSteep = smoothstep(0.93, 0.72, ny);
		const strata = 0.5 + 0.5 * Math.sin(wy * 0.42 + nMacro * 3.8 + nMid * 1.4);
		const midCliff = smoothstep(0.95, 0.80, ny) * smoothstep(22.0, 48.0, wy);
		const highMountain = smoothstep(46.0, 70.0, wy);

		tmpColor.lerp(colDirt, midCliff * 0.45);
		tmpColor.lerp(colSandstone, Math.max(slopeSteep * (0.45 + strata * 0.45), highMountain * strata * 0.48));
		tmpColor.lerp(colCliffRock, Math.max(slopeSteep * 0.82, highMountain * (1.0 - strata * 0.35) * 0.75));
		tmpColor.lerp(colSlatePeak, smoothstep(66.0, 84.0, wy) * (0.42 + slopeSteep * 0.42));

		colors[i * 3] = Math.min(1, Math.max(0, tmpColor.r * shadeVar));
		colors[i * 3 + 1] = Math.min(1, Math.max(0, tmpColor.g * shadeVar));
		colors[i * 3 + 2] = Math.min(1, Math.max(0, tmpColor.b * shadeVar));
	}

	geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	geo.computeBoundingSphere();
	return geo;
}

/** Re-export polygon reference for convenient downstream checks. */
export { EXACT_OUTER_COAST_XZ };
