import * as THREE from 'three';
import { WorldConfig } from '../../config/WorldConfig';
import {
	EXACT_OUTER_COAST_XZ,
	HARBOR_PIERS,
	HARBOR_WALL_VERTEX_COUNT,
	getCoastEdgeOutwardNormal,
	isHarborWallEdge,
	nearestCoastEdgeFast,
} from './exactCoastline';

export const ISLAND_BOTTOM_Y = -12.0;
export const ISLAND_TOP_Y = WorldConfig.ISLAND_BASE_Y; // 2.0 m
export const HARBOR_WALL_TOP_Y = 2.24;
export const HARBOR_PIER_TOP_Y = 2.15;
export const HARBOR_PIER_BOTTOM_Y = -9.0;

/** World span covered by the smooth 1024x1024 grass/beach diffuse texture (3x scaled). */
export const TERRAIN_TEX_SPAN = 4080;
export const TERRAIN_TEX_HALF = TERRAIN_TEX_SPAN * 0.5;
export const TERRAIN_TEX_RES = 1024;

// Approved palette matching the user prompt exactly
const GRASS_RGB = [93, 122, 76] as const; // #5d7a4c lush green grass
const SAND_RGB = [224, 192, 128] as const; // #e0c080 smooth sandy beach
const WET_SAND_RGB = [172, 152, 112] as const;
const HARBOR_CONCRETE_RGB = [156, 154, 148] as const;

export interface BuiltHarborStructures {
	seawallMesh: THREE.Mesh;
	piersGroup: THREE.Group;
	seawallTopY: number;
	pierTopY: number;
	geometries: THREE.BufferGeometry[];
	materials: THREE.Material[];
	textures: THREE.Texture[];
}

export const SCULPTED_HARBOR_WALL_TOP_Y = 0.45;
export const SCULPTED_HARBOR_PIER_TOP_Y = 0.35;

export interface BuiltTerrainAndSeawall {
	islandMesh: THREE.Mesh;
	seawallMesh: THREE.Mesh;
	beachSlopeMesh: THREE.Mesh;
	piersGroup: THREE.Group;
	geometries: THREE.BufferGeometry[];
	materials: THREE.Material[];
	textures: THREE.Texture[];
}

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
	const t = clamp01((x - e0) / (e1 - e0));
	return t * t * (3 - 2 * t);
}

/** Smooth continuous value noise (bilinear interpolation, zero pixel blocks!). */
function hash2(ix: number, iy: number): number {
	const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
	return s - Math.floor(s);
}

function smoothNoise(x: number, y: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = x - ix;
	const fy = y - iy;
	const ux = fx * fx * (3 - 2 * fx);
	const uy = fy * fy * (3 - 2 * fy);
	const a = hash2(ix, iy);
	const b = hash2(ix + 1, iy);
	const c = hash2(ix, iy + 1);
	const d = hash2(ix + 1, iy + 1);
	return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Bake a silky-smooth 1024x1024 diffuse texture (~1.3m/px) covering [-680, 680]:
 * - Lush green grass (#5d7a4c) across the clean interior with subtle organic variation
 * - Smooth golden sandy beach (#e0c080) wrapping naturally around all curved coves & bays
 * - Clean concrete apron lining the engineered U-shaped Southern Harbor quay walls
 */
function createSmoothIslandTexture(): THREE.CanvasTexture {
	const S = TERRAIN_TEX_RES;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;
	const img = ctx.createImageData(S, S);
	const dst = img.data;

	const out = { edgeIndex: 0, dist: 0, signedDist: 0 };
	// Coarse 64x64 pre-pass: cells far inside (> 115m inland) are 100% pure grass.
	const C = 64;
	const cellSpan = TERRAIN_TEX_SPAN / C;
	const cellSkipDiag = cellSpan * 0.75; // safe half-diagonal margin
	const coarse = new Float32Array((C + 1) * (C + 1));
	for (let cy = 0; cy <= C; cy += 1) {
		const wz = -TERRAIN_TEX_HALF + cy * cellSpan;
		for (let cx = 0; cx <= C; cx += 1) {
			const wx = -TERRAIN_TEX_HALF + cx * cellSpan;
			nearestCoastEdgeFast(wx, wz, out);
			coarse[cy * (C + 1) + cx] = out.signedDist;
		}
	}

	const pxPerCell = S / C;
	for (let py = 0; py < S; py += 1) {
		const wz = -TERRAIN_TEX_HALF + ((py + 0.5) / S) * TERRAIN_TEX_SPAN;
		const cy = Math.min(C - 1, Math.floor(py / pxPerCell));
		for (let px = 0; px < S; px += 1) {
			const wx = -TERRAIN_TEX_HALF + ((px + 0.5) / S) * TERRAIN_TEX_SPAN;
			const cx = Math.min(C - 1, Math.floor(px / pxPerCell));
			const i = (py * S + px) * 4;

			// Multi-octave smooth noise (scaled 3x so grain stays natural across 3600x3600m!)
			const nMacro = smoothNoise(wx * 0.0028, wz * 0.0028);
			const nMid = smoothNoise(wx * 0.0093, wz * 0.0093);
			const nFine = smoothNoise(wx * 0.032, wz * 0.032);
			const organic = 0.90 + (nMacro * 0.50 + nMid * 0.34 + nFine * 0.16) * 0.20;

			// Base lush grass (#5d7a4c)
			let r = GRASS_RGB[0] * organic;
			let g = GRASS_RGB[1] * organic;
			let b = GRASS_RGB[2] * organic;

			// Skip exact edge lookup if strictly deep inland (> 300m away) or far out in open water (> 72m)
			const d00 = coarse[cy * (C + 1) + cx];
			const d10 = coarse[cy * (C + 1) + cx + 1];
			const d01 = coarse[(cy + 1) * (C + 1) + cx];
			const d11 = coarse[(cy + 1) * (C + 1) + cx + 1];
			const maxCornerD = Math.max(d00, d10, d01, d11);
			if (maxCornerD < -300 - cellSkipDiag) {
				dst[i] = Math.min(255, Math.max(0, Math.round(r)));
				dst[i + 1] = Math.min(255, Math.max(0, Math.round(g)));
				dst[i + 2] = Math.min(255, Math.max(0, Math.round(b)));
				dst[i + 3] = 255;
				continue;
			}
			const minCornerD = Math.min(d00, d10, d01, d11);
			if (minCornerD > 72 + cellSkipDiag) {
				dst[i] = WET_SAND_RGB[0];
				dst[i + 1] = WET_SAND_RGB[1];
				dst[i + 2] = WET_SAND_RGB[2];
				dst[i + 3] = 255;
				continue;
			}

			nearestCoastEdgeFast(wx, wz, out);
			const edgeIndex = out.edgeIndex;
			const d = out.signedDist;

			// Widen golden sandy beaches along the famous east/west/north coves (3x scaled)
			const isEastBay = wx > 1020 && wz > -720 && wz < 660;
			const isNorthBeach = wz < -840 && wx > 240;
			const isWestBeach = wx < -960 && wz > -180;
			const beachWidth =
				isEastBay ? 198 :
				isNorthBeach ? 150 :
				isWestBeach ? 138 : 108;

			// Smooth transition into golden beach sand (#e0c080) along non-harbor edges
			if (!isHarborWallEdge(edgeIndex)) {
				const sandBlend = smoothstep(-beachWidth - 54, -beachWidth * 0.22 + (nMacro - 0.5) * 42, d);
				const sr = SAND_RGB[0] * (0.94 + nFine * 0.10);
				const sg = SAND_RGB[1] * (0.94 + nFine * 0.10);
				const sb = SAND_RGB[2] * (0.94 + nFine * 0.10);
				r = r + (sr - r) * sandBlend;
				g = g + (sg - g) * sandBlend;
				b = b + (sb - b) * sandBlend;
			} else {
				// Clean harbor concrete promenade right behind the U-shaped quay walls
				const apron = 1.0 - smoothstep(30, 126, Math.abs(d));
				const cr = HARBOR_CONCRETE_RGB[0] * (0.95 + nMid * 0.08);
				const cg = HARBOR_CONCRETE_RGB[1] * (0.95 + nMid * 0.08);
				const cb = HARBOR_CONCRETE_RGB[2] * (0.95 + nMid * 0.08);
				r = r + (cr - r) * apron;
				g = g + (cg - g) * apron;
				b = b + (cb - b) * apron;
			}

			// Darken gently right at/outside shoreline so submerged sand transitions cleanly under turquoise water
			if (d > -12 && !isHarborWallEdge(edgeIndex)) {
				const wet = smoothstep(-12, 54, d);
				r = r + (WET_SAND_RGB[0] - r) * wet * 0.7;
				g = g + (WET_SAND_RGB[1] - g) * wet * 0.7;
				b = b + (WET_SAND_RGB[2] - b) * wet * 0.7;
			}

			dst[i] = Math.min(255, Math.max(0, Math.round(r)));
			dst[i + 1] = Math.min(255, Math.max(0, Math.round(g)));
			dst[i + 2] = Math.min(255, Math.max(0, Math.round(b)));
			dst[i + 3] = 255;
		}
	}

	ctx.putImageData(img, 0, 0);
	const tex = new THREE.CanvasTexture(canvas);
	tex.flipY = false;
	tex.encoding = THREE.sRGBEncoding;
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.anisotropy = 8;
	tex.generateMipmaps = true;
	tex.needsUpdate = true;
	return tex;
}

/** Smooth cast concrete texture for the U-shaped harbor seawalls & rectangular piers. */
function createHarborConcreteTexture(): THREE.CanvasTexture {
	const S = 256;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;
	const img = ctx.createImageData(S, S);
	const data = img.data;

	for (let y = 0; y < S; y += 1) {
		const tide = y > S * 0.58 ? (y - S * 0.58) / (S * 0.42) : 0;
		const darken = 1.0 - tide * 0.30;
		for (let x = 0; x < S; x += 1) {
			const i = (y * S + x) * 4;
			const n = smoothNoise(x * 0.14, y * 0.14);
			const base = (168 + (n - 0.5) * 20) * darken;
			data[i] = Math.min(255, Math.max(0, Math.round(base)));
			data[i + 1] = Math.min(255, Math.max(0, Math.round(base - 2)));
			data[i + 2] = Math.min(255, Math.max(0, Math.round(base - 7)));
			data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);
	ctx.strokeStyle = 'rgba(85, 83, 78, 0.25)';
	ctx.lineWidth = 2;
	for (let p = 0; p < S; p += 64) {
		ctx.beginPath();
		ctx.moveTo(p, 0);
		ctx.lineTo(p, S);
		ctx.stroke();
	}

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	return tex;
}

/** Smooth golden beach sand texture for the gently sloping underwater perimeter beaches. */
function createSmoothSandTexture(): THREE.CanvasTexture {
	const S = 256;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;
	const img = ctx.createImageData(S, S);
	const data = img.data;

	for (let y = 0; y < S; y += 1) {
		const t = y / (S - 1);
		for (let x = 0; x < S; x += 1) {
			const i = (y * S + x) * 4;
			const n = 0.94 + smoothNoise(x * 0.16, y * 0.16) * 0.12;
			data[i] = Math.min(255, Math.round((SAND_RGB[0] + (142 - SAND_RGB[0]) * t) * n));
			data[i + 1] = Math.min(255, Math.round((SAND_RGB[1] + (162 - SAND_RGB[1]) * t) * n));
			data[i + 2] = Math.min(255, Math.round((SAND_RGB[2] + (136 - SAND_RGB[2]) * t) * n));
			data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	return tex;
}

function pushQuadOriented(
	pos: number[],
	norm: number[],
	uv: number[],
	idx: number[],
	a: [number, number, number, number, number],
	b: [number, number, number, number, number],
	c: [number, number, number, number, number],
	d: [number, number, number, number, number],
	enx: number,
	eny: number,
	enz: number
): void {
	const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
	const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
	const fnx = uy * vz - uz * vy;
	const fny = uz * vx - ux * vz;
	const fnz = ux * vy - uy * vx;
	const nLen = Math.hypot(enx, eny, enz) || 1;
	const nx = enx / nLen, ny = eny / nLen, nz = enz / nLen;
	const flip = fnx * nx + fny * ny + fnz * nz < 0;

	const base = pos.length / 3;
	for (const pt of [a, b, c, d]) {
		pos.push(pt[0], pt[1], pt[2]);
		norm.push(nx, ny, nz);
		uv.push(pt[3], pt[4]);
	}
	if (flip) idx.push(base, base + 3, base + 1, base + 1, base + 3, base + 2);
	else idx.push(base, base + 1, base + 3, base + 1, base + 2, base + 3);
}

/**
 * 1) High-resolution smooth island ExtrudeBufferGeometry (curveSegments: 64)
 *    matching the exact silhouette centered at (0, 0), spanning y = -12 to +2.0.
 *    (Uses ExtrudeBufferGeometry for Three.js 0.113.0 compatibility.)
 */
function buildIslandBaseGeometry(): THREE.BufferGeometry {
	const shape = new THREE.Shape();
	for (let i = 0; i < EXACT_OUTER_COAST_XZ.length; i += 1) {
		const [wx, wz] = EXACT_OUTER_COAST_XZ[i];
		if (i === 0) shape.moveTo(wx, -wz);
		else shape.lineTo(wx, -wz);
	}
	shape.closePath();

	const geo = new THREE.ExtrudeBufferGeometry(shape, {
		depth: ISLAND_TOP_Y - ISLAND_BOTTOM_Y,
		bevelEnabled: false,
		curveSegments: 64,
	});
	geo.rotateX(-Math.PI / 2);
	geo.translate(0, ISLAND_BOTTOM_Y, 0);

	// Map world XZ cleanly onto the 1024x1024 smooth grass/beach/harbor diffuse canvas
	const pos = geo.getAttribute('position') as THREE.BufferAttribute;
	const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
	for (let i = 0; i < pos.count; i += 1) {
		const x = pos.getX(i);
		const z = pos.getZ(i);
		const u = (x + TERRAIN_TEX_HALF) / TERRAIN_TEX_SPAN;
		const v = (z + TERRAIN_TEX_HALF) / TERRAIN_TEX_SPAN;
		uv.setXY(i, u, v);
	}
	uv.needsUpdate = true;
	geo.computeVertexNormals();
	geo.computeBoundingSphere();
	return geo;
}

/**
 * 2) Crisp U-shaped Southern Harbor concrete seawall (y = -10.0 to y = 2.24).
 */
function buildHarborSeawallGeometry(
	wallTopY: number = HARBOR_WALL_TOP_Y,
	innerBottomY: number = ISLAND_TOP_Y
): THREE.BufferGeometry {
	const pos: number[] = [];
	const norm: number[] = [];
	const uv: number[] = [];
	const idx: number[] = [];
	const thickness = 5.4;

	for (let i = 0; i < HARBOR_WALL_VERTEX_COUNT - 1; i += 1) {
		const [ax, az] = EXACT_OUTER_COAST_XZ[i];
		const [bx, bz] = EXACT_OUTER_COAST_XZ[i + 1];
		const segLen = Math.hypot(bx - ax, bz - az);
		if (segLen < 0.2) continue;

		const [nx, nz] = getCoastEdgeOutwardNormal(i, EXACT_OUTER_COAST_XZ);
		const inOff = -2.4;
		const outOff = thickness - 2.4;

		const aInX = ax + nx * inOff, aInZ = az + nz * inOff;
		const bInX = bx + nx * inOff, bInZ = bz + nz * inOff;
		const aOutX = ax + nx * outOff, aOutZ = az + nz * outOff;
		const bOutX = bx + nx * outOff, bOutZ = bz + nz * outOff;
		const uSpan = segLen / 28.0;

		pushQuadOriented(
			pos, norm, uv, idx,
			[aOutX, -10.0, aOutZ, 0, 1],
			[bOutX, -10.0, bOutZ, uSpan, 1],
			[bOutX, wallTopY, bOutZ, uSpan, 0],
			[aOutX, wallTopY, aOutZ, 0, 0],
			nx, 0, nz
		);
		pushQuadOriented(
			pos, norm, uv, idx,
			[aInX, innerBottomY, aInZ, 0, 0.2],
			[bInX, innerBottomY, bInZ, uSpan, 0.2],
			[bInX, wallTopY, bInZ, uSpan, 0],
			[aInX, wallTopY, aInZ, 0, 0],
			-nx, 0, -nz
		);
		pushQuadOriented(
			pos, norm, uv, idx,
			[aInX, wallTopY, aInZ, 0, 0],
			[bInX, wallTopY, bInZ, uSpan, 0],
			[bOutX, wallTopY, bOutZ, uSpan, 0.2],
			[aOutX, wallTopY, aOutZ, 0, 0.2],
			0, 1, 0
		);
	}

	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
	geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
	geo.computeBoundingSphere();
	return geo;
}

/**
 * 3) Smoothly sloping 3D golden sandy beach aprons wrapping around the entire
 *    natural coastline (excluding the engineered concrete Southern Harbor).
 */
function buildBeachSlopeGeometry(): THREE.BufferGeometry {
	const pos: number[] = [];
	const norm: number[] = [];
	const uv: number[] = [];
	const idx: number[] = [];
	const n = EXACT_OUTER_COAST_XZ.length;

	// Cross-slope descending gently from inland crest (2.02) through sea level (0.0) to -6.0 (3x horizontal scale)
	const profile: readonly [number, number, number][] = [
		[-36.0, ISLAND_TOP_Y + 0.02, 0.0],
		[0.0, ISLAND_TOP_Y - 0.02, 0.20],
		[33.0, 0.15, 0.44],
		[72.0, -1.8, 0.68],
		[132.0, -6.0, 1.0],
	];

	// Smooth vertex outward normals along non-harbor edges
	const vertNormals: [number, number][] = new Array(n);
	for (let i = 0; i < n; i += 1) {
		const nPrev = getCoastEdgeOutwardNormal((i - 1 + n) % n, EXACT_OUTER_COAST_XZ);
		const nCurr = getCoastEdgeOutwardNormal(i, EXACT_OUTER_COAST_XZ);
		const nx = nPrev[0] + nCurr[0];
		const nz = nPrev[1] + nCurr[1];
		const nl = Math.hypot(nx, nz) || 1;
		vertNormals[i] = [nx / nl, nz / nl];
	}

	let accU = 0;
	for (let i = 0; i < n; i += 1) {
		if (isHarborWallEdge(i)) continue;
		const j = (i + 1) % n;
		const p0 = EXACT_OUTER_COAST_XZ[i];
		const p1 = EXACT_OUTER_COAST_XZ[j];
		const n0 = vertNormals[i];
		const n1 = vertNormals[j];
		const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
		const u0 = accU / 48.0;
		const u1 = (accU + segLen) / 48.0;
		accU += segLen;

		for (let r = 0; r < profile.length - 1; r += 1) {
			const prA = profile[r];
			const prB = profile[r + 1];
			const enx = (n0[0] + n1[0]) * 0.5;
			const enz = (n0[1] + n1[1]) * 0.5;
			const rise = prA[1] - prB[1];
			const run = prB[0] - prA[0];
			const nrmLen = Math.hypot(rise, run) || 1;

			pushQuadOriented(
				pos, norm, uv, idx,
				[p0[0] + n0[0] * prA[0], prA[1], p0[1] + n0[1] * prA[0], u0, prA[2]],
				[p1[0] + n1[0] * prA[0], prA[1], p1[1] + n1[1] * prA[0], u1, prA[2]],
				[p1[0] + n1[0] * prB[0], prB[1], p1[1] + n1[1] * prB[0], u1, prB[2]],
				[p0[0] + n0[0] * prB[0], prB[1], p0[1] + n0[1] * prB[0], u0, prB[2]],
				enx * (rise / nrmLen),
				run / nrmLen,
				enz * (rise / nrmLen)
			);
		}
	}

	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
	geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
	geo.computeBoundingSphere();
	return geo;
}

/**
 * Build the completely clean, road-free smooth 1200x1200m island, sloping sandy
 * beaches, U-shaped Southern Harbor seawall, and rectangular concrete piers.
 */
export function buildTerrainAndSeawall(
	csm?: { setupMaterial: (m: THREE.Material) => void } | null
): BuiltTerrainAndSeawall {
	const islandGeo = buildIslandBaseGeometry();
	const seawallGeo = buildHarborSeawallGeometry();
	const beachGeo = buildBeachSlopeGeometry();

	const islandTex = createSmoothIslandTexture();
	const concreteTex = createHarborConcreteTexture();
	const sandTex = createSmoothSandTexture();

	const islandMat = new THREE.MeshLambertMaterial({
		name: 'IslandSmoothGrassAndSand',
		map: islandTex,
		side: THREE.FrontSide,
	});
	const concreteMat = new THREE.MeshStandardMaterial({
		name: 'SouthernHarborConcrete',
		map: concreteTex,
		roughness: 0.88,
		metalness: 0.04,
		side: THREE.FrontSide,
	});
	const sandMat = new THREE.MeshLambertMaterial({
		name: 'IslandSmoothSandyBeaches',
		map: sandTex,
		side: THREE.FrontSide,
		polygonOffset: true,
		polygonOffsetFactor: -1,
		polygonOffsetUnits: -1,
	});

	if (csm) {
		csm.setupMaterial(islandMat);
		csm.setupMaterial(concreteMat);
		csm.setupMaterial(sandMat);
	}

	const islandMesh = new THREE.Mesh(islandGeo, islandMat);
	islandMesh.name = 'SoutheastBoxIslandBase';
	islandMesh.receiveShadow = true;
	islandMesh.castShadow = false;
	islandMesh.matrixAutoUpdate = false;
	islandMesh.updateMatrix();

	const seawallMesh = new THREE.Mesh(seawallGeo, concreteMat);
	seawallMesh.name = 'SouthernHarborSeawall';
	seawallMesh.receiveShadow = true;
	seawallMesh.castShadow = true;
	seawallMesh.matrixAutoUpdate = false;
	seawallMesh.updateMatrix();

	const beachSlopeMesh = new THREE.Mesh(beachGeo, sandMat);
	beachSlopeMesh.name = 'IslandSandyBeachSlopes';
	beachSlopeMesh.receiveShadow = true;
	beachSlopeMesh.castShadow = false;
	beachSlopeMesh.matrixAutoUpdate = false;
	beachSlopeMesh.updateMatrix();

	// Rectangular concrete piers protruding into the U-shaped Southern Harbor
	const piersGroup = new THREE.Group();
	piersGroup.name = 'SouthernHarborPiers';
	const pierGeometries: THREE.BufferGeometry[] = [];
	const pierHeight = HARBOR_PIER_TOP_Y - HARBOR_PIER_BOTTOM_Y;

	for (const pier of HARBOR_PIERS) {
		const geo = new THREE.BoxBufferGeometry(pier.length, pierHeight, pier.width);
		pierGeometries.push(geo);
		const mesh = new THREE.Mesh(geo, concreteMat);
		mesh.name = pier.id;
		mesh.position.set(pier.x, HARBOR_PIER_BOTTOM_Y + pierHeight * 0.5, pier.z);
		mesh.rotation.y = pier.yaw;
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		mesh.matrixAutoUpdate = false;
		mesh.updateMatrix();
		piersGroup.add(mesh);
	}

	return {
		islandMesh,
		seawallMesh,
		beachSlopeMesh,
		piersGroup,
		geometries: [islandGeo, seawallGeo, beachGeo, ...pierGeometries],
		materials: [islandMat, concreteMat, sandMat],
		textures: [islandTex, concreteTex, sandTex],
	};
}

/**
 * Build just the U-shaped Southern Harbor seawall & 5 concrete piers locked
 * cleanly right at sea level (Y = 0.0) for use with the sculpted heightmap terrain.
 */
export function buildHarborSeawallAndPiers(
	csm?: { setupMaterial: (m: THREE.Material) => void } | null,
	seawallTopY: number = SCULPTED_HARBOR_WALL_TOP_Y,
	pierTopY: number = SCULPTED_HARBOR_PIER_TOP_Y
): BuiltHarborStructures {
	const seawallGeo = buildHarborSeawallGeometry(seawallTopY, -1.5);
	const concreteTex = createHarborConcreteTexture();

	const concreteMat = new THREE.MeshStandardMaterial({
		name: 'SouthernHarborConcrete',
		map: concreteTex,
		roughness: 0.88,
		metalness: 0.04,
		side: THREE.FrontSide,
	});
	if (csm) csm.setupMaterial(concreteMat);

	const seawallMesh = new THREE.Mesh(seawallGeo, concreteMat);
	seawallMesh.name = 'SouthernHarborSeawall';
	seawallMesh.receiveShadow = true;
	seawallMesh.castShadow = true;
	seawallMesh.matrixAutoUpdate = false;
	seawallMesh.updateMatrix();

	const piersGroup = new THREE.Group();
	piersGroup.name = 'SouthernHarborPiers';
	const pierGeometries: THREE.BufferGeometry[] = [];
	const pierHeight = pierTopY - HARBOR_PIER_BOTTOM_Y;

	for (const pier of HARBOR_PIERS) {
		const geo = new THREE.BoxBufferGeometry(pier.length, pierHeight, pier.width);
		pierGeometries.push(geo);
		const mesh = new THREE.Mesh(geo, concreteMat);
		mesh.name = pier.id;
		mesh.position.set(pier.x, HARBOR_PIER_BOTTOM_Y + pierHeight * 0.5, pier.z);
		mesh.rotation.y = pier.yaw;
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		mesh.matrixAutoUpdate = false;
		mesh.updateMatrix();
		piersGroup.add(mesh);
	}

	return {
		seawallMesh,
		piersGroup,
		seawallTopY,
		pierTopY,
		geometries: [seawallGeo, ...pierGeometries],
		materials: [concreteMat],
		textures: [concreteTex],
	};
}
