import test from 'node:test';
import assert from 'node:assert/strict';
import {
	GRID_CELL_SIZE,
	WorldConfig,
	isOutsideWorldBounds,
	validateWorldConfig,
} from './WorldConfig';

test('WorldConfig defines the official CRAY BOX dimensions and architectural scales', () => {
	assert.equal(WorldConfig.WORLD_SIZE, 8000);
	assert.equal(WorldConfig.WORLD_HALF, 4000);
	assert.equal(WorldConfig.SEA_LEVEL, 0);
	assert.equal(WorldConfig.GRID_RES, 160);
	assert.equal(WorldConfig.ANALYSIS_RES, 512);
	assert.equal(WorldConfig.OCEAN_TEXTURE_RES, 512);
	assert.equal(WorldConfig.MAX_ELEVATION, 420);
	assert.equal(WorldConfig.LANE_WIDTH, 4);
	assert.equal(WorldConfig.FLOOR_HEIGHT, 3.5);
	assert.equal(WorldConfig.SIDEWALK_CURB, 0.18);
	assert.equal(WorldConfig.CAR_LENGTH, 4.5);
	assert.equal(WorldConfig.PLAYER_HEIGHT, 1.8);
	assert.equal(WorldConfig.SUN_SHADOW_HALF, 28);
	assert.equal(GRID_CELL_SIZE, 50);
});

test('WorldConfig invariants pass with zero clipping or budget issues', () => {
	assert.deepEqual(validateWorldConfig(), []);
	assert.ok(WorldConfig.SKY_DOME_RADIUS < WorldConfig.CAMERA_FAR);
	assert.ok(WorldConfig.CAMERA_FAR / WorldConfig.CAMERA_NEAR <= 50000);
});

test('isOutsideWorldBounds respects WORLD_HALF + OUT_OF_BOUNDS_MARGIN and deep floor', () => {
	assert.equal(isOutsideWorldBounds(0, 10, 0), false);
	assert.equal(isOutsideWorldBounds(4250, 10, 0), false);
	assert.equal(isOutsideWorldBounds(4251, 10, 0), true);
	assert.equal(isOutsideWorldBounds(0, -61, 0), true);
});
