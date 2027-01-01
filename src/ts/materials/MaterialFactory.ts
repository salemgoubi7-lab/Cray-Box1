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
 * Singleton factory returning lightweight shared PBR materials for Southeast BOX.
 * Textures are generated exactly ONCE and reused across all roads, sidewalks,
 * grass blocks, and bridges — zero per-frame allocations.
 */
export function getSharedMaterials(): SharedMaterialSet {
	if (cachedSet) return cachedSet;

	const asphaltTex = createAsphaltTexture();
	const highwayAsphaltTex = createHighwayAsphaltTexture();
	const sidewalkTex = createSidewalkTexture();
	const grassTex = createGrassTexture();
	const concreteTex = createConcreteTexture();

	const asphaltMaterial = new THREE.MeshStandardMaterial({
		name: 'CrayBoxAsphalt',
		map: asphaltTex,
		roughness: 0.90,
		metalness: 0.04,
		polygonOffset: true,
		polygonOffsetFactor: -1,
		polygonOffsetUnits: -2,
	});

	const highwayAsphaltMaterial = new THREE.MeshStandardMaterial({
		name: 'CrayBoxHighwayAsphalt',
		map: highwayAsphaltTex,
		roughness: 0.88,
		metalness: 0.05,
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
