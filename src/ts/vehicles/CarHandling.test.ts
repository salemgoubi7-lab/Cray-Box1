import test from 'node:test';
import assert from 'node:assert/strict';
import {
	GTA_HANDLING,
	computeSpeedSensitiveSteer,
	resolveGtaTireFriction,
} from './gtaHandling';

test('GTA San Andreas handling constants match low-COM anti-roll tuning', () => {
	assert.equal(GTA_HANDLING.chassisMass, 1550);
	assert.equal(GTA_HANDLING.chassisOffsetY, 0.45);
	assert.deepEqual(GTA_HANDLING.chassisHalfExtents, { x: 1.05, y: 0.45, z: 2.35 });
	assert.equal(GTA_HANDLING.angularDamping, 0.65);
	assert.equal(GTA_HANDLING.linearDamping, 0.05);

	assert.equal(GTA_HANDLING.wheelRadius, 0.42);
	assert.equal(GTA_HANDLING.suspensionStiffness, 36);
	assert.equal(GTA_HANDLING.suspensionRestLength, 0.32);
	assert.equal(GTA_HANDLING.frictionSlip, 2.35);
	assert.equal(GTA_HANDLING.frontFriction, 2.45);
	assert.equal(GTA_HANDLING.rearFrictionGrip, 2.35);
	assert.equal(GTA_HANDLING.rearFrictionBrakeDrift, 1.15);
	assert.equal(GTA_HANDLING.dampingRelaxation, 2.8);
	assert.equal(GTA_HANDLING.dampingCompression, 4.2);
	assert.equal(GTA_HANDLING.maxSuspensionForce, 120000);
	assert.equal(GTA_HANDLING.rollInfluence, 0.01);
	assert.equal(GTA_HANDLING.maxSuspensionTravel, 0.25);
	assert.equal(GTA_HANDLING.customSlidingRotationalSpeed, -30);
	assert.equal(GTA_HANDLING.useCustomSlidingRotationalSpeed, true);

	assert.equal(GTA_HANDLING.antiRollTorque, 1800);
	assert.equal(GTA_HANDLING.maxSteerLowSpeed, 0.52);
	assert.equal(GTA_HANDLING.maxSteerHighSpeed, 0.18);
	assert.equal(GTA_HANDLING.steerSpeedScale, 38);
	assert.equal(GTA_HANDLING.maxSpeed, 42);
	assert.equal(GTA_HANDLING.engineForce, 4800);
	assert.equal(GTA_HANDLING.driftMinSpeed, 6);
	assert.equal(GTA_HANDLING.driftBrakeForce, 28);
	assert.equal(GTA_HANDLING.handbrakeForce, 60);
	assert.equal(GTA_HANDLING.idleParkingBrake, 15);
	assert.equal(GTA_HANDLING.idleBrakeMaxSpeed, 1.0);
});

test('resolveGtaTireFriction keeps balanced grip and drops rear only during handbrake drift > 6 m/s', () => {
	// Front always 2.45
	assert.equal(resolveGtaTireFriction(true, false, 0), 2.45);
	assert.equal(resolveGtaTireFriction(true, true, 25), 2.45);

	// Rear stays 2.35 during normal driving and slow handbrake
	assert.equal(resolveGtaTireFriction(false, false, 20), 2.35);
	assert.equal(resolveGtaTireFriction(false, true, 6), 2.35);
	assert.equal(resolveGtaTireFriction(false, true, 3), 2.35);

	// Rear drops to 1.15 while handbraking above 6 m/s
	assert.equal(resolveGtaTireFriction(false, true, 6.1), 1.15);
	assert.equal(resolveGtaTireFriction(false, true, 25), 1.15);

	// Instant snap back to 2.35 on release
	assert.equal(resolveGtaTireFriction(false, false, 25), 2.35);
});

test('computeSpeedSensitiveSteer lerps smoothly from 0.52 at rest to 0.18 at 38 m/s', () => {
	assert.equal(computeSpeedSensitiveSteer(0, 0), 0);
	assert.equal(computeSpeedSensitiveSteer(0, 38), 0);
	assert.ok(Math.abs(computeSpeedSensitiveSteer(1, 0) - 0.52) < 1e-6);
	assert.ok(Math.abs(computeSpeedSensitiveSteer(1, 38) - 0.18) < 1e-6);
	assert.ok(Math.abs(computeSpeedSensitiveSteer(1, 100) - 0.18) < 1e-6);
	assert.ok(Math.abs(computeSpeedSensitiveSteer(-1, 19) + 0.35) < 1e-6);
});
