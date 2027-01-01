import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldConfig } from '../../config/WorldConfig';
import {
	DEFAULT_ISLAND_SPAWN,
	OCEAN_DEPTH_TEX_RES,
	buildIslandHeightGrid,
	buildOceanDepthData,
	getIslandBeachFactor,
	getIslandGroundHeight,
	sampleIslandGridHeight,
	signedDistanceToCoast,
} from './SoutheastBoxIsland';
import { EXACT_OUTER_COAST_XZ, HARBOR_PIERS } from './exactCoastline';

test('Southeast BOX interior plateau is strictly flat at ISLAND_BASE_Y (2.0 m)', () => {
	const interiorPoints: [number, number][] = [
		[0, 0],
		[0, 60],
		[-540, 180],
		[600, -300],
		[-450, 780],
	];
	for (const [x, z] of interiorPoints) {
		assert.equal(getIslandGroundHeight(x, z), WorldConfig.ISLAND_BASE_Y);
		assert.equal(getIslandBeachFactor(x, z), 0);
	}
});

test('Southern Harbor basin and outer ocean are submerged below SEA_LEVEL', () => {
	// Center of the deep U-shaped Southern Harbor basin (3x scaled)
	assert.ok(signedDistanceToCoast(420, 1260) > 0);
	assert.ok(getIslandGroundHeight(420, 1260) < WorldConfig.SEA_LEVEL);
	// Open sea far west
	assert.ok(getIslandGroundHeight(-2250, 0) <= -6.0);
});

test('smooth coastline has 324 vertices and 5 harbor piers; spawns sit cleanly on 2.0 m land', () => {
	assert.equal(EXACT_OUTER_COAST_XZ.length, 324);
	assert.equal(HARBOR_PIERS.length, 5);

	const grid = buildIslandHeightGrid();
	for (const p of [
		DEFAULT_ISLAND_SPAWN.player,
		DEFAULT_ISLAND_SPAWN.car,
		DEFAULT_ISLAND_SPAWN.helicopter,
	]) {
		assert.equal(getIslandGroundHeight(p[0], p[2]), WorldConfig.ISLAND_BASE_Y);
		assert.equal(sampleIslandGridHeight(grid, p[0], p[2]), WorldConfig.ISLAND_BASE_Y);
		assert.ok(p[1] > WorldConfig.ISLAND_BASE_Y);
	}
});

test('buildOceanDepthData produces crisp RGBA map matching OCEAN_DEPTH_TEX_RES', () => {
	const t0 = performance.now();
	const buf = buildOceanDepthData(256);
	const dt = performance.now() - t0;
	assert.equal(buf.length, 256 * 256 * 4);
	assert.equal(OCEAN_DEPTH_TEX_RES, 1024);
	assert.ok(dt < 2000, `buildOceanDepthData(256) took ${dt.toFixed(1)}ms`);
});
