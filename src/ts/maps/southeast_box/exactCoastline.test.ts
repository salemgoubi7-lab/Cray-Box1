import test from 'node:test';
import assert from 'node:assert/strict';
import {
	EXACT_COAST_BOUNDS,
	EXACT_OUTER_COAST_XZ,
	HARBOR_PIERS,
	HARBOR_WALL_VERTEX_COUNT,
	ISLAND_HALF_SIZE,
	nearestCoastEdge,
	nearestCoastEdgeFast,
	polygonSignedAreaXZ,
	signedDistanceToHarborPiers,
} from './exactCoastline';

test('EXACT_OUTER_COAST_XZ is a smooth, non-self-intersecting 3600x3600m polygon centered at (0,0)', () => {
	assert.equal(EXACT_OUTER_COAST_XZ.length, 324);
	assert.equal(HARBOR_WALL_VERTEX_COUNT, 20);
	assert.ok(polygonSignedAreaXZ(EXACT_OUTER_COAST_XZ) > 5_850_000);

	assert.ok(EXACT_COAST_BOUNDS.minX >= -ISLAND_HALF_SIZE - 0.1);
	assert.ok(EXACT_COAST_BOUNDS.maxX <= ISLAND_HALF_SIZE + 0.1);
	assert.ok(Math.abs(EXACT_COAST_BOUNDS.centerX) < 3.0);
	assert.ok(Math.abs(EXACT_COAST_BOUNDS.centerZ) < 3.0);

	const orient = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]) =>
		(b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

	const n = EXACT_OUTER_COAST_XZ.length;
	for (let i = 0; i < n; i += 1) {
		const a = EXACT_OUTER_COAST_XZ[i];
		const b = EXACT_OUTER_COAST_XZ[(i + 1) % n];
		for (let j = i + 2; j < n; j += 1) {
			if (i === 0 && j === n - 1) continue;
			const c = EXACT_OUTER_COAST_XZ[j];
			const d = EXACT_OUTER_COAST_XZ[(j + 1) % n];
			const hit = orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;
			assert.equal(hit, false, `Coast edges ${i} and ${j} intersect`);
		}
	}
});

test('HARBOR_PIERS defines 5 valid rectangular concrete piers inside the Southern Harbor', () => {
	assert.equal(HARBOR_PIERS.length, 5);
	for (const pier of HARBOR_PIERS) {
		assert.ok(pier.length > 100 && pier.width > 30);
		assert.ok(signedDistanceToHarborPiers(pier.x, pier.z) < 0, `${pier.id} center must be on pier`);
	}
});

test('nearestCoastEdgeFast matches brute-force nearestCoastEdge exactly', () => {
	const out = { edgeIndex: 0, dist: 0, signedDist: 0 };
	const samples: [number, number][] = [
		[0, 0],
		[420, 1260],
		[-1350, 600],
		[1500, -300],
		[-2250, 0],
		[660, 1080],
	];
	for (const [x, z] of samples) {
		const ref = nearestCoastEdge(x, z, EXACT_OUTER_COAST_XZ);
		nearestCoastEdgeFast(x, z, out);
		assert.equal(out.edgeIndex, ref.edgeIndex);
		assert.ok(Math.abs(out.signedDist - ref.signedDist) < 1e-6);
	}
});
