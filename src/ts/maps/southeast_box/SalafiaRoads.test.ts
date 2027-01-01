import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
	SALAFIA_AVENUE_WIDTH,
	SALAFIA_CURB_HEIGHT,
	SALAFIA_ROADS_RAW,
	SALAFIA_ROAD_SCALE,
	SALAFIA_ROAD_SURFACE_Y,
	SALAFIA_STREET_WIDTH,
	scaleSalafiaRoads,
} from '../../../data/salafiaRoadsData';
import { EXACT_OUTER_COAST_XZ, signedDistanceToPolygonXZ } from './exactCoastline';
import {
	buildRadarOverlayFromSalafiaRoads,
	computeIntersectionCurbStats,
	mergeBufferGeometries,
	sampleSmoothedRoadPoints,
} from './SalafiaRoads';

test('embedded SALAFIA_ROADS_RAW has 45 roads scaled 3.0x inside the 3600x3600 island coastline', () => {
	assert.equal(SALAFIA_ROAD_SCALE, 3.0);
	assert.equal(SALAFIA_STREET_WIDTH, 14.0);
	assert.equal(SALAFIA_AVENUE_WIDTH, 20.0);
	assert.equal(SALAFIA_CURB_HEIGHT, 0.08);
	assert.equal(SALAFIA_ROAD_SURFACE_Y, 2.02);

	const scaled = scaleSalafiaRoads(SALAFIA_ROADS_RAW);
	assert.equal(scaled.length, 45);

	const avenues = scaled.filter((r) => r.type === 'avenue');
	const streets = scaled.filter((r) => r.type === 'street');
	assert.equal(avenues.length, 5);
	assert.equal(streets.length, 40);
	for (const a of avenues) assert.equal(a.width, 20.0);
	for (const s of streets) assert.equal(s.width, 14.0);

	// Verify every control point aligns cleanly inside the 3600x3600 island coastline
	for (const road of scaled) {
		for (const p of road.points) {
			const d = signedDistanceToPolygonXZ(p.x, p.z, EXACT_OUTER_COAST_XZ);
			assert.ok(d <= 5.0, `${road.id} point (${p.x},${p.z}) outside coast by ${d}`);
		}
	}

	// Verify CatmullRomCurve3 smoothing produces smooth dense points for curved roads
	const road15 = scaled.find((r) => r.id === 'road_15')!;
	const smoothPts = sampleSmoothedRoadPoints(road15);
	assert.ok(smoothPts.length > road15.points.length * 4);
	for (const p of smoothPts) {
		assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));
	}

	// Verify curbs are automatically stripped inside intersections across all 45 roads
	const curbStats = computeIntersectionCurbStats(scaled);
	assert.equal(curbStats.roadCount, 45);
	assert.ok(curbStats.skippedCurbChunks > 0, `expected skipped intersection curb chunks, got ${curbStats.skippedCurbChunks}`);
	assert.ok(curbStats.keptCurbChunks > curbStats.skippedCurbChunks, 'majority of curb chunks outside intersections should be kept');

	const overlay = buildRadarOverlayFromSalafiaRoads(scaled);
	assert.equal(overlay.innerGrid.length, 45);
});

test('computeIntersectionCurbStats removes curbs inside a simple crossroad', () => {
	const cross = [
		{ id: 'ns', type: 'street' as const, width: 14, curveRadius: 0, closed: false, points: [{ x: 0, z: -80 }, { x: 0, z: 80 }] },
		{ id: 'ew', type: 'street' as const, width: 14, curveRadius: 0, closed: false, points: [{ x: -80, z: 0 }, { x: 80, z: 0 }] },
	];
	const stats = computeIntersectionCurbStats(cross);
	assert.ok(stats.skippedCurbChunks >= 8, `expected crossroad center curbs skipped, got ${stats.skippedCurbChunks}`);
	assert.ok(stats.keptCurbChunks > 0);
});

test('scaleSalafiaRoads deduplicates consecutive identical points and applies 3.0x scaling', () => {
	const raw = {
		roads: [
			{ id: 'ave', type: 'avenue' as const, points: [[0, 0], [100, -50], [100, -50]] as const },
			{ id: 'st', type: 'street' as const, points: [{ x: 10, z: 20 }, { x: 40, z: 20 }] },
		],
	};
	const scaled = scaleSalafiaRoads(raw);
	assert.equal(scaled[0].width, 20.0);
	assert.deepEqual(scaled[0].points, [{ x: 0, z: 0 }, { x: 300, z: -150 }]);
	assert.equal(scaled[1].width, 14.0);
	assert.deepEqual(scaled[1].points, [{ x: 30, z: 60 }, { x: 120, z: 60 }]);
});

test('mergeBufferGeometries merges multiple indexed/non-indexed road meshes into one', () => {
	const a = new THREE.BoxBufferGeometry(14, 0.2, 40);
	const b = new THREE.PlaneBufferGeometry(20, 60);
	const merged = mergeBufferGeometries([a, b]);
	assert.ok(merged);
	assert.equal(merged.index, null);
	const pos = merged.getAttribute('position');
	assert.equal(pos.count, 36 + 6);
	a.dispose();
	b.dispose();
	merged.dispose();
});
