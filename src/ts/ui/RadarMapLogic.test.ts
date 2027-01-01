import test from 'node:test';
import assert from 'node:assert/strict';
import {
	RADAR_COLORS,
	RadarMapData,
	SOUTHEAST_MAP_BOUNDS,
	buildRoadGraph,
	clampPan,
	computeGpsRoute,
	computeRouteDistance,
	formatDistanceLabel,
	mapPxToWorld,
	worldToMapPx,
} from './RadarMapLogic';

test('RADAR_COLORS matches the approved CRAY BOX GTA V palette exactly', () => {
	assert.equal(RADAR_COLORS.ocean, '#0b192c');
	assert.equal(RADAR_COLORS.land, '#1e293b');
	assert.equal(RADAR_COLORS.beach, '#d6c4a1');
	assert.equal(RADAR_COLORS.street, '#64748b');
	assert.equal(RADAR_COLORS.highway, '#f59e0b');
	assert.equal(RADAR_COLORS.gps, '#a855f7');
});

test('worldToMapPx and mapPxToWorld invert accurately across the 3600x3600m map texture', () => {
	const size = 768;
	const samples = [
		{ x: 0, z: 60 },
		{ x: -1800, z: -1740 },
		{ x: 1800, z: 1740 },
	];
	for (const s of samples) {
		const p = worldToMapPx(s.x, s.z, size, SOUTHEAST_MAP_BOUNDS);
		const back = mapPxToWorld(p.px, p.py, size, SOUTHEAST_MAP_BOUNDS);
		assert.ok(Math.abs(back.x - s.x) < 1e-4);
		assert.ok(Math.abs(back.z - s.z) < 1e-4);
	}
});

test('buildRoadGraph and computeGpsRoute handle both empty road-free maps and custom road fixtures', () => {
	const empty: RadarMapData = {
		coastalRingRoad: { points: [], width: 0, closed: false },
		innerGrid: [],
		elevatedHighways: [],
		zoningBlocks: [],
	};
	const emptyGraph = buildRoadGraph(empty);
	assert.equal(emptyGraph.nodes.length, 0);
	const direct = computeGpsRoute(emptyGraph, { x: 0, z: 20 }, { x: 300, z: -200 });
	assert.equal(direct.length, 2);

	const fixture: RadarMapData = {
		coastalRingRoad: {
			points: [
				{ x: -200, z: 0 },
				{ x: 0, z: 0 },
				{ x: 200, z: 0 },
				{ x: 200, z: -200 },
				{ x: 0, z: -200 },
				{ x: -200, z: -200 },
			],
			width: 8,
			closed: true,
		},
		innerGrid: [],
		elevatedHighways: [],
		zoningBlocks: [],
	};
	const graph = buildRoadGraph(fixture);
	assert.equal(graph.nodes.length, 4);
	const route = computeGpsRoute(graph, { x: -210, z: 10 }, { x: 210, z: -210 });
	assert.ok(route.length >= 3);
	const dist = computeRouteDistance(route);
	assert.ok(dist >= Math.hypot(420, 220) * 0.98);
	assert.equal(formatDistanceLabel(420), '420 م');
	assert.ok(formatDistanceLabel(1250).includes('كم'));
});

test('clampPan centers small maps and clamps zoomed maps inside viewport bounds', () => {
	assert.equal(clampPan(100, 0.5, 800, 1000), 150);
	assert.equal(clampPan(200, 2.0, 800, 1000), 0);
	assert.equal(clampPan(-9999, 2.0, 800, 1000), -1200);
});
