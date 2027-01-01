import * as THREE from 'three';
import { WorldConfig } from '../config/WorldConfig';

export interface SharedMaterialSet {
	/** Dark realistic 2-lane asphalt (512x512 repeating CanvasTexture) for inner streets & coastal road. */
	asphaltMaterial: THREE.MeshStandardMaterial;
	/** Wide 4-lane highway asphalt (17m: double solid yellow center lines + dashed white lane dividers). */
	highwayAsphaltMaterial: THREE.MeshStandardMaterial;
	/** Light gray tiled concrete pavement paired with SIDEWALK_CURB = 0.18 m. */
	sidewalkMaterial: THREE.MeshStandardMaterial;
	/** Vibrant sunlit green grass matching the blueprint zoning blocks. */
	grassMaterial: THREE.MeshStandardMaterial;
	/** Clean cast architectural concrete for elevated bridge decks, barriers & columns. */
	bridgeConcreteMaterial: THREE.MeshStandardMaterial;
	/** Release all cached GPU materials and textures cleanly. */
	dispose: () => void;
}

/** Authoritative curb height exported for Stage 3 road & block mesh builders. */
export const SIDEWALK_CURB_HEIGHT = WorldConfig.SIDEWALK_CURB; // 0.18 m

let cachedSet: SharedMaterialSet | null = null;

function detHash(ix: number, iy: number): number {
	const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
	return s - Math.floor(s);
}

/**
 * Generates a single 512x512 repeating 4-lane city avenue asphalt texture (16 m wide):
 * - Dark realistic asphalt with subtle tire-wear bands down all 4 lanes
 * - Solid white outer edge lines (both shoulders)
 * - Crisp double solid amber-yellow center divider lines
 * - Symmetric dashed white lane dividers splitting outbound & inbound pairs
 */
function createAsphaltTexture(): THREE.CanvasTexture {
	const S = 512;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;

	// Base dark asphalt
	const img = ctx.createImageData(S, S);
	const data = img.data;
	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			const i = (y * S + x) * 4;
			const g1 = detHash(x >> 1, y >> 1);
			const g2 = detHash(x >> 3, y >> 3);
			const base = 56 + (g1 * 0.65 + g2 * 0.35 - 0.5) * 18;
			data[i] = Math.min(255, Math.max(0, Math.round(base)));
			data[i + 1] = Math.min(255, Math.max(0, Math.round(base + 1)));
			data[i + 2] = Math.min(255, Math.max(0, Math.round(base + 4)));
			data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);

	// 4 subtle tire-track darkening bands (2 outbound + 2 inbound)
	ctx.fillStyle = 'rgba(26, 28, 32, 0.22)';
	ctx.fillRect(S * 0.08, 0, S * 0.11, S);
	ctx.fillRect(S * 0.29, 0, S * 0.11, S);
	ctx.fillRect(S * 0.60, 0, S * 0.11, S);
	ctx.fillRect(S * 0.81, 0, S * 0.11, S);

	// Solid white outer edge lines
	ctx.fillStyle = 'rgba(238, 240, 242, 0.92)';
	ctx.fillRect(10, 0, 10, S);
	ctx.fillRect(S - 20, 0, 10, S);

	// Dashed white lane dividers between each pair of lanes
	ctx.fillStyle = 'rgba(244, 245, 246, 0.93)';
	const dashCount = 4;
	const period = S / dashCount;
	const dashLen = period * 0.48;
	for (let d = 0; d < dashCount; d += 1) {
		const y = d * period + period * 0.16;
		ctx.fillRect(126, y, 8, dashLen);
		ctx.fillRect(378, y, 8, dashLen);
	}

	// Double solid amber-yellow center divider lines
	ctx.fillStyle = 'rgba(245, 188, 32, 0.96)';
	ctx.fillRect(242, 0, 8, S);
	ctx.fillRect(262, 0, 8, S);

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	return tex;
}

/**
 * Generates a single 512x512 repeating 4-lane GTA highway asphalt texture (17 m wide):
 * - Dark heavy-duty asphalt with subtle tire-wear bands in all 4 lanes
 * - Solid white outer edge lines (both shoulders)
 * - Crisp dashed white lane divider splitting outbound (left) and inbound (right) pairs
 * - Double solid yellow center lines flanking the central 1.0 m concrete median
 */
function createHighwayAsphaltTexture(): THREE.CanvasTexture {
	const S = 512;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;

	// Slightly deeper highway slate asphalt
	const img = ctx.createImageData(S, S);
	const data = img.data;
	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			const i = (y * S + x) * 4;
			const g1 = detHash(x >> 1, y >> 1);
			const g2 = detHash(x >> 3, y >> 3);
			const base = 52 + (g1 * 0.65 + g2 * 0.35 - 0.5) * 18;
			data[i] = Math.min(255, Math.max(0, Math.round(base)));
			data[i + 1] = Math.min(255, Math.max(0, Math.round(base + 1)));
			data[i + 2] = Math.min(255, Math.max(0, Math.round(base + 4)));
			data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);

	// 4 subtle tire-track darkening bands (2 outbound + 2 inbound)
	ctx.fillStyle = 'rgba(22, 24, 28, 0.24)';
	ctx.fillRect(S * 0.08, 0, S * 0.11, S);
	ctx.fillRect(S * 0.29, 0, S * 0.11, S);
	ctx.fillRect(S * 0.60, 0, S * 0.11, S);
	ctx.fillRect(S * 0.81, 0, S * 0.11, S);

	// Outer solid white shoulder lines
	ctx.fillStyle = 'rgba(240, 242, 244, 0.92)';
	ctx.fillRect(10, 0, 10, S);
	ctx.fillRect(S - 20, 0, 10, S);

	// Dashed white lane dividers between the 2 lanes on each side
	// (total 17 m: median ±0.50m => px 241..271; lane midpoints at ±4.5m => px 121 & 391)
	ctx.fillStyle = 'rgba(244, 246, 248, 0.94)';
	const dashCount = 4;
	const period = S / dashCount;
	const dashLen = period * 0.48;
	for (let d = 0; d < dashCount; d += 1) {
		const y = d * period + period * 0.16;
		ctx.fillRect(117, y, 8, dashLen);
		ctx.fillRect(387, y, 8, dashLen);
	}

	// Double solid amber-yellow lines flanking the central 1.0 m median barrier
	ctx.fillStyle = 'rgba(245, 188, 32, 0.96)';
	ctx.fillRect(216, 0, 8, S);
	ctx.fillRect(228, 0, 8, S);
	ctx.fillRect(276, 0, 8, S);
	ctx.fillRect(288, 0, 8, S);

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	return tex;
}

/** Light gray concrete paver tiles (256x256 repeating). */
function createSidewalkTexture(): THREE.CanvasTexture {
	const S = 256;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;

	ctx.fillStyle = '#c4c0b6';
	ctx.fillRect(0, 0, S, S);

	// Subtle stone speckle
	const tiles = 4;
	const step = S / tiles;
	for (let ty = 0; ty < tiles; ty += 1) {
		for (let tx = 0; tx < tiles; tx += 1) {
			const tone = 188 + Math.round((detHash(tx, ty) - 0.5) * 14);
			ctx.fillStyle = `rgb(${tone}, ${tone - 3}, ${tone - 9})`;
			ctx.fillRect(tx * step + 2, ty * step + 2, step - 4, step - 4);
		}
	}

	// Crisp expansion joint lines
	ctx.strokeStyle = 'rgba(115, 112, 104, 0.45)';
	ctx.lineWidth = 2;
	for (let i = 0; i <= tiles; i += 1) {
		const p = i * step;
		ctx.beginPath();
		ctx.moveTo(p, 0);
		ctx.lineTo(p, S);
		ctx.stroke();

		ctx.beginPath();
		ctx.moveTo(0, p);
		ctx.lineTo(S, p);
		ctx.stroke();
	}

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 2;
	tex.needsUpdate = true;
	return tex;
}

/** Vibrant organic grass texture (256x256 repeating) matched to blueprint zoning blocks. */
function createGrassTexture(): THREE.CanvasTexture {
	const S = 256;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;
	const img = ctx.createImageData(S, S);
	const data = img.data;

	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			const i = (y * S + x) * 4;
			const n1 = detHash(x >> 2, y >> 2);
			const n2 = detHash(x >> 4, y >> 4);
			const v = 0.92 + (n1 * 0.55 + n2 * 0.45) * 0.16;
			data[i] = Math.min(255, Math.round(118 * v));
			data[i + 1] = Math.min(255, Math.round(162 * v));
			data[i + 2] = Math.min(255, Math.round(74 * v));
			data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 2;
	tex.needsUpdate = true;
	return tex;
}

/** Clean cast architectural concrete texture (256x256 repeating) for bridges & barriers. */
function createConcreteTexture(): THREE.CanvasTexture {
	const S = 256;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;

	ctx.fillStyle = '#bab8b2';
	ctx.fillRect(0, 0, S, S);

	const img = ctx.getImageData(0, 0, S, S);
	const data = img.data;
	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			const i = (y * S + x) * 4;
			const g = detHash(x >> 1, y >> 1);
			const base = 184 + (g - 0.5) * 16;
			data[i] = Math.min(255, Math.max(0, Math.round(base)));
			data[i + 1] = Math.min(255, Math.max(0, Math.round(base - 1)));
			data[i + 2] = Math.min(255, Math.max(0, Math.round(base - 5)));
			data[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);

	// Subtle formwork panel seams
	ctx.strokeStyle = 'rgba(128, 126, 120, 0.25)';
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(0, S / 2);
	ctx.lineTo(S, S / 2);
	ctx.stroke();

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.anisotropy = 2;
	tex.needsUpdate = true;
	return tex;
}

/**
 * Smooth bilinear value noise helper for procedural normal/roughness maps (zero allocations).
 */
function smoothNoise2D(x: number, y: number): number {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = x - ix;
	const fy = y - iy;
	const ux = fx * fx * (3 - 2 * fx);
	const uy = fy * fy * (3 - 2 * fy);
	const a = detHash(ix, iy);
	const b = detHash(ix + 1, iy);
	const c = detHash(ix, iy + 1);
	const d = detHash(ix + 1, iy + 1);
	return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Convert a scalar height buffer (0..1) into a seamless tangent-space NormalMap CanvasTexture.
 */
function heightFieldToNormalTexture(
	heights: Float32Array,
	size: number,
	strength: number,
	repeat: boolean = true
): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d')!;
	const img = ctx.createImageData(size, size);
	const dst = img.data;
	const mask = size - 1;
	const isPow2 = (size & mask) === 0;

	const sample = (x: number, y: number) => {
		const wx = isPow2 ? (x & mask) : ((x % size) + size) % size;
		const wy = isPow2 ? (y & mask) : ((y % size) + size) % size;
		return heights[wy * size + wx];
	};

	for (let y = 0; y < size; y += 1) {
		for (let x = 0; x < size; x += 1) {
			const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
			const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
			const nx = -dx;
			const ny = -dy;
			const nz = 1.0;
			const invLen = 1.0 / Math.hypot(nx, ny, nz);
			const i = (y * size + x) * 4;
			dst[i] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
			dst[i + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
			dst[i + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
			dst[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
	tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	return tex;
}

let cachedAsphaltNormal: THREE.CanvasTexture | null = null;
let cachedAsphaltRoughness: THREE.CanvasTexture | null = null;
let cachedCarBodyNormal: THREE.CanvasTexture | null = null;
let cachedTireTreadNormal: THREE.CanvasTexture | null = null;
let cachedTerrainNormal: THREE.CanvasTexture | null = null;
let cachedTerrainRoughness: THREE.CanvasTexture | null = null;
let cachedGoldenHourEnv: THREE.CanvasTexture | null = null;

/** Fine aggregate asphalt normal map (256x256, repeating) for road micro-relief. */
export function getSharedAsphaltNormalMap(): THREE.CanvasTexture {
	if (cachedAsphaltNormal) return cachedAsphaltNormal;
	const S = 256;
	const h = new Float32Array(S * S);
	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			const fine = detHash(x, y) * 0.45;
			const med = smoothNoise2D(x * 0.14, y * 0.14) * 0.35;
			const macro = smoothNoise2D(x * 0.04, y * 0.04) * 0.20;
			h[y * S + x] = fine + med + macro;
		}
	}
	cachedAsphaltNormal = heightFieldToNormalTexture(h, S, 1.35, true);
	return cachedAsphaltNormal;
}

/** Subtle tire-wear roughness variation map for asphalt (256x256, repeating). */
export function getSharedAsphaltRoughnessMap(): THREE.CanvasTexture {
	if (cachedAsphaltRoughness) return cachedAsphaltRoughness;
	const S = 256;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;
	const img = ctx.createImageData(S, S);
	const dst = img.data;
	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			const i = (y * S + x) * 4;
			const g = detHash(x >> 1, y >> 1);
			const m = smoothNoise2D(x * 0.05, y * 0.05);
			const v = Math.round(205 + (g * 0.5 + m * 0.5 - 0.5) * 48);
			dst[i] = v;
			dst[i + 1] = v;
			dst[i + 2] = v;
			dst[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);
	// Slightly glossier polished rubber tire-track streaks
	ctx.fillStyle = 'rgba(135, 135, 135, 0.38)';
	ctx.fillRect(S * 0.10, 0, S * 0.10, S);
	ctx.fillRect(S * 0.30, 0, S * 0.10, S);
	ctx.fillRect(S * 0.60, 0, S * 0.10, S);
	ctx.fillRect(S * 0.80, 0, S * 0.10, S);

	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.anisotropy = 2;
	tex.needsUpdate = true;
	cachedAsphaltRoughness = tex;
	return tex;
}

/** Subtle automotive metallic clearcoat orange-peel normal map (128x128). */
export function getSharedCarBodyNormalMap(): THREE.CanvasTexture {
	if (cachedCarBodyNormal) return cachedCarBodyNormal;
	const S = 128;
	const h = new Float32Array(S * S);
	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			h[y * S + x] = smoothNoise2D(x * 0.32, y * 0.32) * 0.65 + detHash(x, y) * 0.35;
		}
	}
	cachedCarBodyNormal = heightFieldToNormalTexture(h, S, 0.32, true);
	return cachedCarBodyNormal;
}

/** Repeating rubber tire tread normal map (128x128) with crisp diagonal sipes. */
export function getSharedTireTreadNormalMap(): THREE.CanvasTexture {
	if (cachedTireTreadNormal) return cachedTireTreadNormal;
	const S = 128;
	const h = new Float32Array(S * S);
	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			const groove = Math.sin((x + y * 0.5) * 0.49) > 0.25 ? 0.0 : 0.72;
			const rib = (x % 32) < 4 ? -0.35 : 0.0;
			const grain = detHash(x, y) * 0.16;
			h[y * S + x] = groove + rib + grain;
		}
	}
	cachedTireTreadNormal = heightFieldToNormalTexture(h, S, 1.85, true);
	return cachedTireTreadNormal;
}

/** Procedural rugged rock strata, crevices & granular soil normal map (256x256, repeating). */
export function getSharedTerrainNormalMap(): THREE.CanvasTexture {
	if (cachedTerrainNormal) return cachedTerrainNormal;
	const S = 256;
	const h = new Float32Array(S * S);
	for (let y = 0; y < S; y += 1) {
		const ny = y / S;
		for (let x = 0; x < S; x += 1) {
			const nx = x / S;
			const macro = smoothNoise2D(nx * 8, ny * 8) * 0.45;
			const mid = smoothNoise2D(nx * 20, ny * 20) * 0.28;
			const fine = smoothNoise2D(nx * 44, ny * 44) * 0.16;
			// Ridged strata lines for rugged hillside rock crevices
			const ridge = Math.abs(Math.sin((ny * 14 + macro * 2.4) * Math.PI)) * 0.26;
			const grit = detHash(x, y) * 0.09;
			h[y * S + x] = macro + mid + fine + ridge + grit;
		}
	}
	cachedTerrainNormal = heightFieldToNormalTexture(h, S, 2.35, true);
	cachedTerrainNormal.repeat.set(42, 42);
	return cachedTerrainNormal;
}

/** Subtle terrain roughness map (256x256, repeating): varied matte rock and lush grass. */
export function getSharedTerrainRoughnessMap(): THREE.CanvasTexture {
	if (cachedTerrainRoughness) return cachedTerrainRoughness;
	const S = 256;
	const canvas = document.createElement('canvas');
	canvas.width = S;
	canvas.height = S;
	const ctx = canvas.getContext('2d')!;
	const img = ctx.createImageData(S, S);
	const dst = img.data;
	for (let y = 0; y < S; y += 1) {
		for (let x = 0; x < S; x += 1) {
			const i = (y * S + x) * 4;
			const n = smoothNoise2D(x * 0.08, y * 0.08);
			const f = detHash(x >> 1, y >> 1);
			const v = Math.round(212 + (n * 0.65 + f * 0.35 - 0.5) * 46);
			dst[i] = v;
			dst[i + 1] = v;
			dst[i + 2] = v;
			dst[i + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);
	const tex = new THREE.CanvasTexture(canvas);
	tex.wrapS = THREE.RepeatWrapping;
	tex.wrapT = THREE.RepeatWrapping;
	tex.repeat.set(42, 42);
	tex.anisotropy = 2;
	tex.needsUpdate = true;
	cachedTerrainRoughness = tex;
	return tex;
}

/**
 * Lightweight 256x128 equirectangular Golden Hour reflection map so metallic car paint,
 * chrome trims, and tinted glass pick up crisp sunset sky/horizon reflections at zero GPU cost.
 */
export function getGoldenHourEnvMap(): THREE.CanvasTexture {
	if (cachedGoldenHourEnv) return cachedGoldenHourEnv;
	const W = 256;
	const H = 128;
	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext('2d')!;

	// Sky-to-horizon-to-ground gradient
	const grad = ctx.createLinearGradient(0, 0, 0, H);
	grad.addColorStop(0.0, '#1f2e5e'); // deep dusk indigo zenith
	grad.addColorStop(0.28, '#6e527d'); // cool lavender/mauve dusk sky
	grad.addColorStop(0.47, '#f29f58'); // glowing golden amber horizon
	grad.addColorStop(0.51, '#ffd089'); // bright sunset horizon rim
	grad.addColorStop(0.56, '#6f513b'); // warm ground reflection bounce
	grad.addColorStop(1.0, '#2c221b'); // dark grounded underside
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, W, H);

	// Bright low-angle Golden Hour sun specular hotspot
	const sunX = W * 0.62;
	const sunY = H * 0.43;
	const sunGrad = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 44);
	sunGrad.addColorStop(0.0, 'rgba(255, 248, 220, 1.0)');
	sunGrad.addColorStop(0.22, 'rgba(255, 196, 102, 0.85)');
	sunGrad.addColorStop(0.6, 'rgba(245, 142, 66, 0.25)');
	sunGrad.addColorStop(1.0, 'rgba(245, 142, 66, 0.0)');
	ctx.fillStyle = sunGrad;
	ctx.fillRect(0, 0, W, H);

	const tex = new THREE.CanvasTexture(canvas);
	tex.mapping = THREE.EquirectangularReflectionMapping;
	tex.encoding = THREE.sRGBEncoding;
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearFilter;
	tex.needsUpdate = true;
	cachedGoldenHourEnv = tex;
	return tex;
}

/**
 * Singleton factory returning lightweight shared PBR materials for Southeast BOX.
 * Textures are generated exactly ONCE and reused across all roads, sidewalks,
 * grass blocks, and bridges — zero per-frame allocations.
 */
export function getSharedMaterials(): SharedMaterialSet {
	if (cachedSet) return cachedSet;

	const asphaltTex = createAsphaltTexture();
	const asphaltNormal = getSharedAsphaltNormalMap();
	const asphaltRoughness = getSharedAsphaltRoughnessMap();
	const highwayAsphaltTex = createHighwayAsphaltTexture();
	const sidewalkTex = createSidewalkTexture();
	const grassTex = createGrassTexture();
	const concreteTex = createConcreteTexture();

	const asphaltMaterial = new THREE.MeshStandardMaterial({
		name: 'CrayBoxAsphalt',
		map: asphaltTex,
		normalMap: asphaltNormal,
		normalScale: new THREE.Vector2(0.55, 0.55),
		roughnessMap: asphaltRoughness,
		roughness: 0.88,
		metalness: 0.06,
		polygonOffset: true,
		polygonOffsetFactor: -1,
		polygonOffsetUnits: -2,
	});

	const highwayAsphaltMaterial = new THREE.MeshStandardMaterial({
		name: 'CrayBoxHighwayAsphalt',
		map: highwayAsphaltTex,
		normalMap: asphaltNormal,
		normalScale: new THREE.Vector2(0.55, 0.55),
		roughnessMap: asphaltRoughness,
		roughness: 0.85,
		metalness: 0.07,
		polygonOffset: true,
		polygonOffsetFactor: -1,
		polygonOffsetUnits: -2,
	});

	const sidewalkMaterial = new THREE.MeshStandardMaterial({
		name: 'CrayBoxSidewalk',
		map: sidewalkTex,
		roughness: 0.92,
		metalness: 0.0,
	});

	const grassMaterial = new THREE.MeshStandardMaterial({
		name: 'CrayBoxBlockGrass',
		map: grassTex,
		roughness: 0.96,
		metalness: 0.0,
	});

	const bridgeConcreteMaterial = new THREE.MeshStandardMaterial({
		name: 'CrayBoxBridgeConcrete',
		map: concreteTex,
		roughness: 0.85,
		metalness: 0.05,
	});

	const textures = [asphaltTex, highwayAsphaltTex, sidewalkTex, grassTex, concreteTex];
	const materials = [
		asphaltMaterial,
		highwayAsphaltMaterial,
		sidewalkMaterial,
		grassMaterial,
		bridgeConcreteMaterial,
	];

	cachedSet = {
		asphaltMaterial,
		highwayAsphaltMaterial,
		sidewalkMaterial,
		grassMaterial,
		bridgeConcreteMaterial,
		dispose: () => {
			for (const mat of materials) mat.dispose();
			for (const tex of textures) tex.dispose();
			cachedSet = null;
		},
	};

	return cachedSet;
}
