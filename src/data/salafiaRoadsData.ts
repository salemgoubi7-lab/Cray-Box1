/**
 * Embedded custom road network for Salafia City from city-layout-1200m__1__0ea003b3.json
 * (salafia_roads.json). Loads instantaneously with zero fetch requests.
 *
 * Every road point's x and z coordinate is scaled by SALAFIA_ROAD_SCALE (3.0x) to align
 * 100% with the 3600 x 3600 unit island coastline and Southern Harbor:
 * - City streets: 14.0 units wide
 * - Main avenues: 20.0 units wide
 * - Concrete curbs: 0.08 units tall (low beveled profile, no physics collider)
 */

export const SALAFIA_ROAD_SCALE = 3.0;
export const SALAFIA_STREET_WIDTH = 14.0;
export const SALAFIA_AVENUE_WIDTH = 20.0;
export const SALAFIA_CURB_HEIGHT = 0.08;
export const SALAFIA_CURB_WIDTH = 1.4;
export const SALAFIA_ROAD_SURFACE_Y = 2.02;

export type SalafiaRoadType = 'street' | 'avenue' | 'highway';

export type SalafiaRawPoint =
	| readonly [number, number]
	| readonly [number, number, number]
	| { x: number; z: number; y?: number };

export interface SalafiaRoadEntry {
	id?: string;
	name?: string;
	type?: SalafiaRoadType;
	width?: number;
	curveRadius?: number;
	closed?: boolean;
	points: readonly SalafiaRawPoint[];
}

export interface SalafiaRoadsFile {
	mapScaleMeters?: number;
	version?: number;
	roads: readonly SalafiaRoadEntry[];
}

export interface ScaledSalafiaRoad {
	id: string;
	type: SalafiaRoadType;
	width: number;
	curveRadius: number;
	closed: boolean;
	points: { x: number; z: number }[];
}

export const SALAFIA_ROADS_RAW: SalafiaRoadsFile = {
	"mapScaleMeters": 1200,
	"roads": []
};

function normalizeRawPoint(p: SalafiaRawPoint): { x: number; z: number } {
	if (Array.isArray(p)) {
		const x = Number(p[0]);
		const z = p.length >= 3 ? Number(p[2]) : Number(p[1]);
		return { x, z };
	}
	return { x: Number((p as { x: number; z: number }).x), z: Number((p as { x: number; z: number }).z) };
}

/**
 * Normalize, deduplicate, and scale every road point (x * 3, z * 3) to align 100%
 * with the 3600 x 3600 unit island, assigning 14u width to streets and 20u to avenues.
 */
export function scaleSalafiaRoads(
	input: SalafiaRoadsFile | readonly SalafiaRoadEntry[],
	scale: number = SALAFIA_ROAD_SCALE
): ScaledSalafiaRoad[] {
	const rawList = Array.isArray(input) ? input : (input as SalafiaRoadsFile)?.roads ?? [];
	const result: ScaledSalafiaRoad[] = [];

	for (let i = 0; i < rawList.length; i += 1) {
		const r = rawList[i];
		if (!r || !Array.isArray(r.points) || r.points.length < 2) continue;

		const type: SalafiaRoadType =
			r.type === 'avenue' || r.type === 'highway' ? r.type : 'street';
		const width =
			type === 'avenue' || type === 'highway'
				? SALAFIA_AVENUE_WIDTH
				: r.width && r.width >= 15
					? SALAFIA_AVENUE_WIDTH
					: SALAFIA_STREET_WIDTH;

		const pts: { x: number; z: number }[] = [];
		for (let k = 0; k < r.points.length; k += 1) {
			const np = normalizeRawPoint(r.points[k]);
			if (!Number.isFinite(np.x) || !Number.isFinite(np.z)) continue;
			const sx = Math.round(np.x * scale * 100) / 100;
			const sz = Math.round(np.z * scale * 100) / 100;
			// Deduplicate consecutive identical points (prevents zero-tangent NaNs in CatmullRomCurve3)
			if (pts.length > 0 && Math.hypot(sx - pts[pts.length - 1].x, sz - pts[pts.length - 1].z) < 0.1) {
				continue;
			}
			pts.push({ x: sx, z: sz });
		}
		if (pts.length < 2) continue;

		result.push({
			id: r.id || r.name || `salafia_road_${i}`,
			type,
			width,
			curveRadius: r.curveRadius ? r.curveRadius * scale : 0,
			closed: !!r.closed,
			points: pts,
		});
	}

	return result;
}
