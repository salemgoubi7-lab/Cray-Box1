import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	CRAYWOOD_LETTER_HEIGHT,
	CRAYWOOD_LETTER_WIDTH,
	CRAYWOOD_SIGN_CENTER_X,
	CRAYWOOD_SIGN_Z,
	CRAYWOOD_TEXT,
	CRAYWOOD_TOTAL_SPAN,
	buildCraywoodSign,
	computeCraywoodLetterPlacements,
} from './CraywoodSign';
import {
	buildElevatedRoadsAndCarveTerrain,
	createHeightmapSamplerFromLuminance,
} from './TerrainElevation';

describe('CRAYWOOD hill sign', () => {
	it('places 8 bold uppercase letters across 140u width at Y ≈ 55-65 on the northern mountain', () => {
		const lum = new Float32Array(64 * 64).fill(0.32);
		const sampler = createHeightmapSamplerFromLuminance(lum, 64, 64, true);
		const sculpted = buildElevatedRoadsAndCarveTerrain(sampler, [], 128);

		const placements = computeCraywoodLetterPlacements(
			sculpted.sampleHeight,
			CRAYWOOD_SIGN_CENTER_X,
			CRAYWOOD_SIGN_Z,
			CRAYWOOD_TOTAL_SPAN
		);

		assert.equal(placements.length, 8);
		assert.equal(placements.map((p) => p.char).join(''), CRAYWOOD_TEXT);

		const firstX = placements[0].x - CRAYWOOD_LETTER_WIDTH * 0.5;
		const lastX = placements[placements.length - 1].x + CRAYWOOD_LETTER_WIDTH * 0.5;
		assert.ok(Math.abs((lastX - firstX) - CRAYWOOD_TOTAL_SPAN) < 0.01);

		for (const pl of placements) {
			assert.ok(
				pl.baseY >= 54 && pl.baseY <= 68,
				`letter ${pl.char} baseY=${pl.baseY.toFixed(1)} should sit around Y ≈ 55-65`
			);
		}
	});

	it('merges all white letters into 1 single BufferGeometry and all steel poles into 1 BufferGeometry', () => {
		const flat = () => 60.0;
		const built = buildCraywoodSign(flat);

		assert.equal(built.letterCount, 8);
		assert.equal(built.geometries.length, 2); // 1 letters geo + 1 poles geo
		assert.equal(built.materials.length, 2);
		assert.equal(built.lettersMesh.name, 'CraywoodSignLetters');
		assert.equal(built.polesMesh.name, 'CraywoodSignSteelPoles');

		// Verify bounding box height matches ~18 units and width matches ~140 units
		built.lettersMesh.geometry.computeBoundingBox();
		const bb = built.lettersMesh.geometry.boundingBox!;
		const spanX = bb.max.x - bb.min.x;
		const spanY = bb.max.y - bb.min.y;
		assert.ok(spanX >= 136 && spanX <= 144, `expected sign width ~140, got ${spanX}`);
		assert.ok(
			spanY >= CRAYWOOD_LETTER_HEIGHT - 1 && spanY <= CRAYWOOD_LETTER_HEIGHT + 2,
			`expected sign height ~18, got ${spanY}`
		);

		// Verify steel poles extend deeply below letter bases into the hillside
		built.polesMesh.geometry.computeBoundingBox();
		const pbb = built.polesMesh.geometry.boundingBox!;
		assert.ok(pbb.min.y < 45, `expected support poles anchored deeply below 60, got minY=${pbb.min.y}`);

		for (const g of built.geometries) g.dispose();
		for (const m of built.materials) m.dispose();
	});
});
