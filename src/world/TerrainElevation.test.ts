import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	ROAD_SAMPLE_STEP,
	TERRAIN_MAX_ELEVATION,
	TERRAIN_SEA_LEVEL,
	applyGaussian3x3,
	buildElevatedRoadsAndCarveTerrain,
	buildSculptedTerrainGeometry,
	createHeightmapSamplerFromLuminance,
	densifyRoadPolylineXZ,
} from './TerrainElevation';
import { ScaledSalafiaRoad } from '../data/salafiaRoadsData';
import { EXACT_OUTER_COAST_XZ, HARBOR_PIERS } from '../ts/maps/southeast_box/exactCoastline';

function makeFlatLuminance(w: number, h: number, val: number): Float32Array {
	const arr = new Float32Array(w * h);
	arr.fill(val);
	return arr;
}

function makeSyntheticHillLuminance(w: number, h: number): Float32Array {
	const arr = new Float32Array(w * h);
	for (let y = 0; y < h; y += 1) {
		const nz = (y / (h - 1)) * 2 - 1;
		for (let x = 0; x < w; x += 1) {
			const nx = (x / (w - 1)) * 2 - 1;
			// Smooth northern hill peak near (0, -0.35) + gentler southern ridge
			const dNorth = Math.hypot(nx - 0.0, nz + 0.35);
			const northHill = Math.exp(-(dNorth * dNorth) / 0.06);
			const basePlateau = 0.25;
			arr[y * w + x] = Math.min(1, basePlateau + northHill * 0.75);
		}
	}
	return arr;
}

function makeTestRoad(
	id: string,
	pts: [number, number][],
	width: number = 14,
	type: 'avenue' | 'street' = 'street',
	curveRadius: number = 0
): ScaledSalafiaRoad {
	return {
		id,
		type,
		width,
		closed: false,
		curveRadius,
		points: pts.map(([x, z]) => ({ x, z })),
	};
}

describe('TerrainElevation pipeline', () => {
	it('applyGaussian3x3 preserves constant fields and smooths spikes', () => {
		const flat = makeFlatLuminance(8, 8, 0.5);
		const flatOut = applyGaussian3x3(flat, 8, 8);
		for (let i = 0; i < flatOut.length; i += 1) {
			assert.ok(Math.abs(flatOut[i] - 0.5) < 1e-6);
		}

		const spike = makeFlatLuminance(9, 9, 0.0);
		spike[4 * 9 + 4] = 1.0;
		const spikeOut = applyGaussian3x3(spike, 9, 9);
		assert.ok(Math.abs(spikeOut[4 * 9 + 4] - 0.25) < 1e-6, 'center weight 4/16 = 0.25');
		assert.ok(Math.abs(spikeOut[4 * 9 + 3] - 0.125) < 1e-6, 'axial weight 2/16 = 0.125');
		assert.ok(Math.abs(spikeOut[3 * 9 + 3] - 0.0625) < 1e-6, 'corner weight 1/16 = 0.0625');
	});

	it('maps city luminance 0..45m, raises northern mountain to Y=85, and locks coastline & harbor at 0.0', () => {
		const lum = makeFlatLuminance(64, 64, 1.0);
		const sampler = createHeightmapSamplerFromLuminance(lum, 64, 64, true);

		// Deep interior outside northern mountain ridge should stay ~45.0m
		const cityPeakY = sampler.sampleBaseElevation(0, -100);
		assert.ok(
			Math.abs(cityPeakY - 45.0) < 0.5,
			`expected city plateau ~45.0, got ${cityPeakY}`
		);

		// Enlarged northern mountain peak should reach ~85.0m
		const mountainPeakY = sampler.sampleBaseElevation(-25, -560);
		assert.ok(
			mountainPeakY >= 80.0 && mountainPeakY <= 89.0,
			`expected northern mountain peak ~${TERRAIN_MAX_ELEVATION}, got ${mountainPeakY}`
		);

		// Zero luminance interior maps near sea level (clamped slightly dry inland)
		const zeroSampler = createHeightmapSamplerFromLuminance(makeFlatLuminance(64, 64, 0.0), 64, 64, false);
		assert.ok(zeroSampler.sampleBaseElevation(1750, 1750) < TERRAIN_SEA_LEVEL);

		// Every outer coastline vertex must be locked cleanly at sea level (Y = 0.0)
		for (let i = 0; i < EXACT_OUTER_COAST_XZ.length; i += 8) {
			const [cx, cz] = EXACT_OUTER_COAST_XZ[i];
			const cy = sampler.sampleBaseElevation(cx, cz);
			assert.ok(
				Math.abs(cy - TERRAIN_SEA_LEVEL) < 0.15,
				`coast vertex ${i} (${cx},${cz}) should be locked at 0.0, got ${cy}`
			);
		}

		// Harbor basin in front of piers must stay submerged below sea level
		assert.ok(sampler.sampleBaseElevation(270, 1200) < TERRAIN_SEA_LEVEL);
		const pierUpper = HARBOR_PIERS[1];
		assert.ok(sampler.sampleBaseElevation(pierUpper.x, pierUpper.z) < TERRAIN_SEA_LEVEL);
	});

	it('densifyRoadPolylineXZ subdivides straight and curved roads to <= 12.0u steps', () => {
		const straight = makeTestRoad('straight', [[-200, 0], [200, 0]], 14, 'street', 0);
		const denseStraight = densifyRoadPolylineXZ(straight, ROAD_SAMPLE_STEP);
		assert.equal(ROAD_SAMPLE_STEP, 12.0);
		assert.ok(denseStraight.length >= 34);
		for (let i = 0; i < denseStraight.length - 1; i += 1) {
			const d = Math.hypot(
				denseStraight[i + 1].x - denseStraight[i].x,
				denseStraight[i + 1].z - denseStraight[i].z
			);
			assert.ok(d <= ROAD_SAMPLE_STEP + 1e-3, `segment ${i} length ${d} exceeds ${ROAD_SAMPLE_STEP}`);
		}

		const curved = makeTestRoad(
			'curved',
			[[-150, -100], [0, 50], [150, -80]],
			20,
			'avenue',
			40
		);
		const denseCurved = densifyRoadPolylineXZ(curved, ROAD_SAMPLE_STEP);
		for (let i = 0; i < denseCurved.length - 1; i += 1) {
			const d = Math.hypot(
				denseCurved[i + 1].x - denseCurved[i].x,
				denseCurved[i + 1].z - denseCurved[i].z
			);
			assert.ok(d <= ROAD_SAMPLE_STEP + 1e-3, `curved segment ${i} length ${d} exceeds ${ROAD_SAMPLE_STEP}`);
		}
	});

	it('conforms road splines above max cross-width terrain height with zero grass clipping', () => {
		const lum = makeSyntheticHillLuminance(128, 128);
		const sampler = createHeightmapSamplerFromLuminance(lum, 128, 128, true);

		const northSouth = makeTestRoad('ns', [[0, -900], [0, 300]], 20, 'avenue');
		const eastWest = makeTestRoad('ew', [[-450, -350], [450, -350]], 14, 'street');
		const result = buildElevatedRoadsAndCarveTerrain(sampler, [northSouth, eastWest], 128);

		assert.equal(result.heights.length, 129 * 129);
		assert.equal(result.elevatedRoads.length, 2);
		assert.ok(result.stats.maxHeight >= 80, `expected enlarged mountain peak >= 80m, got ${result.stats.maxHeight}`);
		assert.ok(result.stats.carvedVertices > 0, 'expected carved roadbed vertices');
		assert.ok(result.stats.equalizedIntersections > 0, 'expected intersection equalization');

		// Verify EVERY road vertex sits >= max(leftEdge, center, rightEdge) terrain height
		for (const er of result.elevatedRoads) {
			const pts = er.points;
			for (let i = 0; i < pts.length; i += 1) {
				const p = pts[i];
				const pPrev = pts[i > 0 ? i - 1 : i];
				const pNext = pts[i < pts.length - 1 ? i + 1 : i];
				const dx = pNext.x - pPrev.x;
				const dz = pNext.z - pPrev.z;
				const len = Math.hypot(dx, dz) || 1;
				const rx = dz / len;
				const rz = -dx / len;
				const maxT = Math.max(
					result.sampleHeight(p.x - rx * er.halfW, p.z - rz * er.halfW),
					result.sampleHeight(p.x, p.z),
					result.sampleHeight(p.x + rx * er.halfW, p.z + rz * er.halfW)
				);
				assert.ok(
					p.y + 0.25 >= maxT + 0.25 - 1e-3,
					`road ${er.road.id}[${i}] deck ${p.y + 0.25} buried under terrain ${maxT}`
				);
			}
		}

		// sampleHeight() must match heights grid vertices exactly
		const stride = result.gridRes + 1;
		const testXi = 64;
		const testZi = 40;
		const wx = -result.halfSize + (testXi / result.gridRes) * result.worldSize;
		const wz = -result.halfSize + (testZi / result.gridRes) * result.worldSize;
		assert.ok(
			Math.abs(result.sampleHeight(wx, wz) - result.heights[testZi * stride + testXi]) < 1e-4
		);
	});

	it('buildSculptedTerrainGeometry produces unit upward normals and PBR vertex colors', () => {
		const lum = makeSyntheticHillLuminance(64, 64);
		const sampler = createHeightmapSamplerFromLuminance(lum, 64, 64, true);
		const sculpted = buildElevatedRoadsAndCarveTerrain(sampler, [], 64);
		const geo = buildSculptedTerrainGeometry(sculpted);

		const pos = geo.getAttribute('position');
		const norm = geo.getAttribute('normal');
		const col = geo.getAttribute('color');
		const idx = geo.getIndex();

		assert.equal(pos.count, 65 * 65);
		assert.equal(norm.count, 65 * 65);
		assert.equal(col.count, 65 * 65);
		assert.ok(idx && idx.count === 64 * 64 * 6);

		for (let i = 0; i < pos.count; i += 17) {
			const nx = norm.getX(i);
			const ny = norm.getY(i);
			const nz = norm.getZ(i);
			const len = Math.hypot(nx, ny, nz);
			assert.ok(Math.abs(len - 1.0) < 1e-3, `normal at ${i} not unit length: ${len}`);
			assert.ok(ny > 0, `normal at ${i} should face upward, got ny=${ny}`);

			const r = col.getX(i);
			const g = col.getY(i);
			const b = col.getZ(i);
			assert.ok(r >= 0 && r <= 1 && g >= 0 && g <= 1 && b >= 0 && b <= 1);
		}
		geo.dispose();
	});
});
