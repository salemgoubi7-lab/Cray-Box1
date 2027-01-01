import * as THREE from 'three';
import { mergeBufferGeometries } from '../ts/maps/southeast_box/SalafiaRoads';

export const CRAYWOOD_TEXT = 'CRAYWOOD';
export const CRAYWOOD_LETTER_HEIGHT = 18;
export const CRAYWOOD_LETTER_WIDTH = 12;
export const CRAYWOOD_LETTER_DEPTH = 2.4;
export const CRAYWOOD_TOTAL_SPAN = 140; // spaced cleanly across 140 units width
export const CRAYWOOD_STROKE = 2.6;
export const CRAYWOOD_POLE_DEPTH = 24; // extends deeply into steep hillside

/** Placement across the wide south-facing cliff face of the enlarged northern mountain. */
export const CRAYWOOD_SIGN_CENTER_X = -25;
export const CRAYWOOD_SIGN_Z = -478; // south-facing slope (Y ≈ 58-63) overlooking Southeast BOX & Harbor

interface BoxPart {
	/** Normalized center X relative to letter width [-0.5..+0.5]. */
	cx: number;
	/** Normalized center Y relative to letter height [0..1]. */
	cy: number;
	/** Normalized width fraction of letter width. */
	w: number;
	/** Normalized height fraction of letter height. */
	h: number;
	/** Optional Z-axis rotation (radians) for diagonals (R, A, Y, W, D). */
	rotZ?: number;
}

/**
 * Crisp Low-Poly uppercase block letter recipes constructed purely from clean Box primitives.
 * Every letter fills the exact 12 x 18 unit bounding box cleanly.
 */
const LETTER_BOX_RECIPES: Record<string, readonly BoxPart[]> = {
	C: [
		{ cx: -0.39, cy: 0.50, w: 0.22, h: 0.90 }, // left spine
		{ cx: 0.02, cy: 0.92, w: 0.92, h: 0.16 },  // top bar
		{ cx: 0.02, cy: 0.08, w: 0.92, h: 0.16 },  // bottom bar
	],
	R: [
		{ cx: -0.39, cy: 0.50, w: 0.22, h: 1.00 }, // left spine
		{ cx: -0.02, cy: 0.92, w: 0.86, h: 0.16 }, // top bar
		{ cx: -0.02, cy: 0.52, w: 0.86, h: 0.15 }, // mid bar
		{ cx: 0.36, cy: 0.72, w: 0.22, h: 0.44 },  // upper right bowl
		{ cx: 0.20, cy: 0.24, w: 0.22, h: 0.56, rotZ: 0.48 }, // diagonal leg
	],
	A: [
		{ cx: -0.24, cy: 0.49, w: 0.21, h: 1.04, rotZ: -0.27 }, // left slanted leg
		{ cx: 0.24, cy: 0.49, w: 0.21, h: 1.04, rotZ: 0.27 },   // right slanted leg
		{ cx: 0.00, cy: 0.36, w: 0.62, h: 0.15 },               // crossbar
		{ cx: 0.00, cy: 0.92, w: 0.34, h: 0.16 },               // apex cap
	],
	Y: [
		{ cx: -0.22, cy: 0.74, w: 0.22, h: 0.58, rotZ: 0.44 },  // upper left arm
		{ cx: 0.22, cy: 0.74, w: 0.22, h: 0.58, rotZ: -0.44 },  // upper right arm
		{ cx: 0.00, cy: 0.26, w: 0.24, h: 0.54 },               // lower stem
	],
	W: [
		{ cx: -0.37, cy: 0.50, w: 0.18, h: 1.02, rotZ: 0.14 },  // outer left
		{ cx: -0.12, cy: 0.34, w: 0.17, h: 0.68, rotZ: -0.22 }, // inner left
		{ cx: 0.12, cy: 0.34, w: 0.17, h: 0.68, rotZ: 0.22 },   // inner right
		{ cx: 0.37, cy: 0.50, w: 0.18, h: 1.02, rotZ: -0.14 },  // outer right
	],
	O: [
		{ cx: -0.39, cy: 0.50, w: 0.22, h: 0.92 }, // left spine
		{ cx: 0.39, cy: 0.50, w: 0.22, h: 0.92 },  // right spine
		{ cx: 0.00, cy: 0.92, w: 0.88, h: 0.16 },  // top bar
		{ cx: 0.00, cy: 0.08, w: 0.88, h: 0.16 },  // bottom bar
	],
	D: [
		{ cx: -0.39, cy: 0.50, w: 0.22, h: 1.00 }, // left spine
		{ cx: -0.05, cy: 0.92, w: 0.76, h: 0.16 }, // top bar
		{ cx: -0.05, cy: 0.08, w: 0.76, h: 0.16 }, // bottom bar
		{ cx: 0.36, cy: 0.50, w: 0.22, h: 0.78 },  // right vertical face
		{ cx: 0.28, cy: 0.86, w: 0.20, h: 0.16, rotZ: -0.65 }, // upper chamfer
		{ cx: 0.28, cy: 0.14, w: 0.20, h: 0.16, rotZ: 0.65 },  // lower chamfer
	],
};

export interface BuiltCraywoodSign {
	group: THREE.Group;
	lettersMesh: THREE.Mesh;
	polesMesh: THREE.Mesh;
	geometries: THREE.BufferGeometry[];
	materials: THREE.Material[];
	letterCount: number;
	totalSpan: number;
	letterPlacements: { char: string; x: number; baseY: number; z: number }[];
}

/**
 * Compute world placement coordinates for each of the 8 letters of CRAYWOOD
 * spaced evenly across 140 units width on the south-facing northern mountain slope.
 */
export function computeCraywoodLetterPlacements(
	sampleHeight: (x: number, z: number) => number,
	centerX: number = CRAYWOOD_SIGN_CENTER_X,
	signZ: number = CRAYWOOD_SIGN_Z,
	totalSpan: number = CRAYWOOD_TOTAL_SPAN
): { char: string; x: number; baseY: number; z: number }[] {
	const count = CRAYWOOD_TEXT.length;
	const firstCenter = centerX - (totalSpan - CRAYWOOD_LETTER_WIDTH) * 0.5;
	const step = count > 1 ? (totalSpan - CRAYWOOD_LETTER_WIDTH) / (count - 1) : 0;
	const placements: { char: string; x: number; baseY: number; z: number }[] = [];

	for (let i = 0; i < count; i += 1) {
		const char = CRAYWOOD_TEXT[i];
		const x = firstCenter + i * step;
		// Snap each letter base to the highest terrain point across its own base so no letter clips
		const hL = sampleHeight(x - CRAYWOOD_LETTER_WIDTH * 0.45, signZ);
		const hC = sampleHeight(x, signZ);
		const hR = sampleHeight(x + CRAYWOOD_LETTER_WIDTH * 0.45, signZ);
		const baseY = Math.max(hL, hC, hR) + 1.2;
		placements.push({ char, x, baseY, z: signZ });
	}
	return placements;
}

/**
 * Build the iconic giant white 3D Low-Poly "CRAYWOOD" hill sign:
 * - 8 uppercase block letters (18u tall x 12u wide, spaced across 140u width)
 * - ALL white letters merged into 1 single BufferGeometry (1 draw call)
 * - ALL dark steel support poles merged into 1 single BufferGeometry (1 draw call)
 */
export function buildCraywoodSign(
	sampleHeight: (x: number, z: number) => number,
	csm?: { setupMaterial: (m: THREE.Material) => void } | null,
	centerX: number = CRAYWOOD_SIGN_CENTER_X,
	signZ: number = CRAYWOOD_SIGN_Z
): BuiltCraywoodSign {
	const group = new THREE.Group();
	group.name = 'CraywoodHillSign';

	const placements = computeCraywoodLetterPlacements(sampleHeight, centerX, signZ, CRAYWOOD_TOTAL_SPAN);
	const letterParts: THREE.BufferGeometry[] = [];
	const poleParts: THREE.BufferGeometry[] = [];
	const mat4 = new THREE.Matrix4();
	const pos = new THREE.Vector3();
	const quat = new THREE.Quaternion();
	const euler = new THREE.Euler();
	const scale = new THREE.Vector3(1, 1, 1);

	for (const pl of placements) {
		const recipe = LETTER_BOX_RECIPES[pl.char] ?? LETTER_BOX_RECIPES.O;
		for (const part of recipe) {
			const box = new THREE.BoxBufferGeometry(
				part.w * CRAYWOOD_LETTER_WIDTH,
				part.h * CRAYWOOD_LETTER_HEIGHT,
				CRAYWOOD_LETTER_DEPTH
			);
			pos.set(
				pl.x + part.cx * CRAYWOOD_LETTER_WIDTH,
				pl.baseY + part.cy * CRAYWOOD_LETTER_HEIGHT,
				pl.z
			);
			euler.set(0, 0, part.rotZ ?? 0);
			quat.setFromEuler(euler);
			mat4.compose(pos, quat, scale);
			box.applyMatrix4(mat4);
			letterParts.push(box);
		}

		// Two sturdy dark steel support poles per letter extending deeply into the mountain slope
		for (const pxOff of [-3.4, 3.4]) {
			const poleX = pl.x + pxOff;
			const poleTopY = pl.baseY + CRAYWOOD_LETTER_HEIGHT * 0.62;
			const slopeY = sampleHeight(poleX, pl.z - 1.1);
			const poleBottomY = Math.min(slopeY - CRAYWOOD_POLE_DEPTH, pl.baseY - 10);
			const poleH = Math.max(8, poleTopY - poleBottomY);

			const pole = new THREE.BoxBufferGeometry(0.95, poleH, 0.95);
			pole.translate(poleX, poleBottomY + poleH * 0.5, pl.z - CRAYWOOD_LETTER_DEPTH * 0.45);
			poleParts.push(pole);

			// Diagonal rear brace tying into hillside behind letter
			const brace = new THREE.BoxBufferGeometry(0.65, 11.5, 0.65);
			pos.set(poleX, pl.baseY + 2.8, pl.z - 4.4);
			euler.set(0.68, 0, 0);
			quat.setFromEuler(euler);
			mat4.compose(pos, quat, scale);
			brace.applyMatrix4(mat4);
			poleParts.push(brace);
		}
	}

	const mergedLetters = mergeBufferGeometries(letterParts)!;
	const mergedPoles = mergeBufferGeometries(poleParts)!;
	for (const g of letterParts) g.dispose();
	for (const g of poleParts) g.dispose();

	const letterMat = new THREE.MeshStandardMaterial({
		name: 'CraywoodSignWhiteMat',
		color: 0xf8fafc,
		emissive: 0x242a32,
		emissiveIntensity: 0.22,
		roughness: 0.58,
		metalness: 0.04,
		flatShading: true,
	});
	const poleMat = new THREE.MeshStandardMaterial({
		name: 'CraywoodSignSteelMat',
		color: 0x2a2f36,
		roughness: 0.72,
		metalness: 0.55,
		flatShading: true,
	});
	if (csm) {
		csm.setupMaterial(letterMat);
		csm.setupMaterial(poleMat);
	}

	const lettersMesh = new THREE.Mesh(mergedLetters, letterMat);
	lettersMesh.name = 'CraywoodSignLetters';
	lettersMesh.castShadow = true;
	lettersMesh.receiveShadow = true;
	lettersMesh.matrixAutoUpdate = false;
	lettersMesh.updateMatrix();

	const polesMesh = new THREE.Mesh(mergedPoles, poleMat);
	polesMesh.name = 'CraywoodSignSteelPoles';
	polesMesh.castShadow = true;
	polesMesh.receiveShadow = true;
	polesMesh.matrixAutoUpdate = false;
	polesMesh.updateMatrix();

	group.add(lettersMesh);
	group.add(polesMesh);

	return {
		group,
		lettersMesh,
		polesMesh,
		geometries: [mergedLetters, mergedPoles],
		materials: [letterMat, poleMat],
		letterCount: placements.length,
		totalSpan: CRAYWOOD_TOTAL_SPAN,
		letterPlacements: placements,
	};
}
