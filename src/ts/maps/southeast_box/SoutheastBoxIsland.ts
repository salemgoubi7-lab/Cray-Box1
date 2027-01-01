import { WorldConfig } from '../../config/WorldConfig';
import {
	EXACT_OUTER_COAST_VEC2,
	Vec2XZ,
	isHarborWallEdge,
	nearestCoastEdgeFast,
	signedDistanceToHarborPiers,
} from './exactCoastline';

export type { Vec2XZ };

/** Lightweight 128x128 physics heightfield region covering the 3600x3600m island + shallow bay margin. */
export const PHYSICS_GRID_RES = 128;
export const PHYSICS_GRID_SIZE = 4320;
export const PHYSICS_GRID_HALF = PHYSICS_GRID_SIZE * 0.5; // 2160 m

/** Ultra-smooth 1024x1024 ocean depth texture region focused tightly around the 3600x3600m island (~5.27m/px). */
export const OCEAN_DEPTH_SPAN = 5400;
export const OCEAN_DEPTH_HALF = OCEAN_DEPTH_SPAN * 0.5; // 2700 m
export const OCEAN_DEPTH_TEX_RES = 1024;

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
	const t = clamp01((x - edge0) / (edge1 - edge0));
	return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

/** Authoritative smooth island outline derived from EXACT_OUTER_COAST_XZ (1200x1200m centered at 0,0). */
export const SOUTHEAST_ISLAND_POLYGON: readonly Vec2XZ[] = EXACT_OUTER_COAST_VEC2;

/** Legacy empty export kept solely for backward compatibility. */
export const NORTHERN_CANAL_PATH: readonly Vec2XZ[] = [];

export function distanceToNorthernCanal(_x: number, _z: number): number {
	return Infinity;
}

/**
 * Signed distance to the smooth island + Southern Harbor shoreline:
 * - negative => dry land
 * - 0        => shoreline
 * - positive => open water / harbor basin
 */
const _coastOut = { edgeIndex: 0, dist: 0, signedDist: 0 };

export function signedDistanceToCoast(x: number, z: number): number {
	nearestCoastEdgeFast(x, z, _coastOut);
	return _coastOut.signedDist;
}

/**
 * Authoritative height query matching TerrainAndSeawall.ts:
 * - Strictly flat ISLAND_BASE_Y (2.0 m) across the clean interior
 * - Smooth golden sand slope down through sea level (0.0 m) across all natural coves
 * - Steep engineered concrete seawall drop-off inside the U-shaped Southern Harbor
 */
export function getIslandGroundHeight(x: number, z: number): number {
	nearestCoastEdgeFast(x, z, _coastOut);
	const edgeIndex = _coastOut.edgeIndex;
	const d = _coastOut.signedDist;
	const base = WorldConfig.ISLAND_BASE_Y; // 2.0 m

	if (d <= 0) return base;

	if (isHarborWallEdge(edgeIndex)) {
		return d <= 12.0 ? -6.0 : lerp(-6.0, WorldConfig.SEABED_DEPTH, smoothstep(12.0, 420.0, d));
	}

	if (d <= 33.0) return lerp(base, 0.15, d / 33.0);
	if (d <= 72.0) return lerp(0.15, -1.8, (d - 33.0) / 39.0);
	if (d <= 132.0) return lerp(-1.8, -6.0, (d - 72.0) / 60.0);
	return lerp(-6.0, WorldConfig.SEABED_DEPTH, smoothstep(132.0, 780.0, d));
}

/** Returns 0 on the inland grass plateau and 1 across the smooth sandy perimeter beaches. */
export function getIslandBeachFactor(x: number, z: number): number {
	nearestCoastEdgeFast(x, z, _coastOut);
	if (isHarborWallEdge(_coastOut.edgeIndex)) return 0;
	return smoothstep(-144.0, -12.0, _coastOut.signedDist);
}

/** Build a tight 129x129 heightfield covering 1440x1440m centered at (0,0) for crisp physics. */
export function buildIslandHeightGrid(): number[][] {
	const res = PHYSICS_GRID_RES;
	const grid: number[][] = [];
	for (let zi = 0; zi <= res; zi += 1) {
		const z = -PHYSICS_GRID_HALF + (zi / res) * PHYSICS_GRID_SIZE;
		const row: number[] = [];
		for (let xi = 0; xi <= res; xi += 1) {
			const x = -PHYSICS_GRID_HALF + (xi / res) * PHYSICS_GRID_SIZE;
			row.push(getIslandGroundHeight(x, z));
		}
		grid.push(row);
	}
	return grid;
}

/** Exact bilinear/triangle-plane lookup matching Cannon.js Heightfield centered at (0,0). */
export function sampleIslandGridHeight(grid: number[][], worldX: number, worldZ: number): number {
	if (!Number.isFinite(worldX) || !Number.isFinite(worldZ)) return WorldConfig.SEA_LEVEL;
	if (Math.abs(worldX) > PHYSICS_GRID_HALF || Math.abs(worldZ) > PHYSICS_GRID_HALF) {
		return WorldConfig.SEABED_DEPTH;
	}
	const res = PHYSICS_GRID_RES;
	const u = clamp01((worldX + PHYSICS_GRID_HALF) / PHYSICS_GRID_SIZE);
	const v = clamp01((worldZ + PHYSICS_GRID_HALF) / PHYSICS_GRID_SIZE);
	const gx = Math.min(res - 0.0001, Math.max(0, u * res));
	const gz = Math.min(res - 0.0001, Math.max(0, v * res));
	const x0 = Math.floor(gx);
	const z0 = Math.floor(gz);
	const fx = gx - x0;
	const fz = gz - z0;
	const h00 = grid[z0][x0];
	const h10 = grid[z0][x0 + 1];
	const h01 = grid[z0 + 1][x0];
	const h11 = grid[z0 + 1][x0 + 1];
	if (fx <= fz) {
		return h00 + fx * (h11 - h01) + fz * (h01 - h00);
	}
	return h00 + fx * (h10 - h00) + fz * (h11 - h10);
}

/**
 * Default player, car, and helicopter spawn right near the center of the massive
 * 3600x3600m GTA San Andreas-scale island overlooking the terrain and Southern Harbor.
 */
export const DEFAULT_ISLAND_SPAWN = {
	player: [0, WorldConfig.ISLAND_BASE_Y + 0.9, 60] as [number, number, number],
	car: [-18, WorldConfig.ISLAND_BASE_Y + 0.7, 72] as [number, number, number],
	helicopter: [22, WorldConfig.ISLAND_BASE_Y + 1.1, 76] as [number, number, number],
	lookAt: [270, WorldConfig.SEA_LEVEL + 2, 1020] as [number, number, number],
};

/**
 * Bake an ultra-smooth 1024x1024 RGBA ocean depth texture tightly focused over
 * [-2700, 2700] (~5.27m/px) so turquoise coastal shallows, deep ocean blue, and
 * gentle shoreline foam blend seamlessly with zero pixelation or blocky edges.
 */
export function buildOceanDepthData(size: number = OCEAN_DEPTH_TEX_RES): Uint8Array {
	const data = new Uint8Array(size * size * 4);
	const maxShallowDist = 705;
	const tmp = { edgeIndex: 0, dist: 0, signedDist: 0 };

	// Coarse 64x64 skip grid: skip exact evaluation in pure deep ocean or pure interior land.
	const C = 64;
	const cellSpan = OCEAN_DEPTH_SPAN / C;
	const margin = cellSpan * 0.85;
	const coarse = new Float32Array((C + 1) * (C + 1));
	for (let cy = 0; cy <= C; cy += 1) {
		const wz = -OCEAN_DEPTH_HALF + cy * cellSpan;
		for (let cx = 0; cx <= C; cx += 1) {
			const wx = -OCEAN_DEPTH_HALF + cx * cellSpan;
			nearestCoastEdgeFast(wx, wz, tmp);
			const pierD = signedDistanceToHarborPiers(wx, wz);
			coarse[cy * (C + 1) + cx] = tmp.signedDist < pierD ? tmp.signedDist : pierD;
		}
	}

	const pxPerCell = size / C;
	for (let py = 0; py < size; py += 1) {
		const wz = -OCEAN_DEPTH_HALF + ((py + 0.5) / size) * OCEAN_DEPTH_SPAN;
		const cy = Math.min(C - 1, Math.floor(py / pxPerCell));
		for (let px = 0; px < size; px += 1) {
			const wx = -OCEAN_DEPTH_HALF + ((px + 0.5) / size) * OCEAN_DEPTH_SPAN;
			const cx = Math.min(C - 1, Math.floor(px / pxPerCell));
			const i = (py * size + px) * 4;

			const d00 = coarse[cy * (C + 1) + cx];
			const d10 = coarse[cy * (C + 1) + cx + 1];
			const d01 = coarse[(cy + 1) * (C + 1) + cx];
			const d11 = coarse[(cy + 1) * (C + 1) + cx + 1];
			const minD = Math.min(d00, d10, d01, d11);
			const maxD = Math.max(d00, d10, d01, d11);

			if (minD > maxShallowDist + margin) {
				// Pure deep ocean
				data[i] = 255;
				data[i + 1] = 0;
				data[i + 2] = 0;
				data[i + 3] = 255;
				continue;
			}
			if (maxD < -18 - margin) {
				// Pure interior dry land
				data[i] = 0;
				data[i + 1] = 0;
				data[i + 2] = 255;
				data[i + 3] = 255;
				continue;
			}

			nearestCoastEdgeFast(wx, wz, tmp);
			const pierD = signedDistanceToHarborPiers(wx, wz);
			const d = tmp.signedDist < pierD ? tmp.signedDist : pierD;

			// R: silky-smooth seaward depth gradient (0 shoreline -> 1 deep ocean blue)
			const depthNorm = smoothstep(-6, maxShallowDist, d);
			// G: delicate shoreline foam halo hugging beaches and concrete piers
			const shoreBand = d >= -12 && d <= 72 ? smoothstep(72, 9, Math.abs(d - 6)) : 0;
			// B: crisp anti-aliased dry land mask
			const land = smoothstep(7.5, -7.5, d);

			data[i] = Math.round(depthNorm * 255);
			data[i + 1] = Math.round(shoreBand * 255);
			data[i + 2] = Math.round(land * 255);
			data[i + 3] = 255;
		}
	}
	return data;
}
