/**
 * GTA San Andreas style arcade-realistic vehicle handling parameters
 * and pure physics update helpers (zero heavy dependencies).
 */
export const GTA_HANDLING = {
	// 1. Exact car.glb body hitbox (width 1.22, height 1.06, length 2.50) & low center of mass
	chassisHalfExtents: { x: 0.61, y: 0.53, z: 1.25 },
	chassisOffsetY: 0.37,
	chassisOffsetZ: 0.04,
	chassisMass: 1550,
	angularDamping: 0.65,
	linearDamping: 0.05,

	// 2. Suspension & tire options
	wheelRadius: 0.42,
	suspensionStiffness: 36,
	suspensionRestLength: 0.32,
	frictionSlip: 2.35,
	frontFriction: 2.45,
	rearFrictionGrip: 2.35,
	rearFrictionBrakeDrift: 1.15,
	dampingRelaxation: 2.8,
	dampingCompression: 4.2,
	maxSuspensionForce: 120000,
	rollInfluence: 0.01,
	maxSuspensionTravel: 0.25,
	customSlidingRotationalSpeed: -30,
	useCustomSlidingRotationalSpeed: true,

	// 3. Per-frame update tuning
	antiRollTorque: 1800,
	antiRollMinUpY: 0.3,
	maxSteerLowSpeed: 0.52,
	maxSteerHighSpeed: 0.18,
	steerSpeedScale: 38,
	maxSpeed: 42,
	reverseMaxSpeed: 18,
	engineForce: 4800,
	driftMinSpeed: 6,
	driftBrakeForce: 28,
	handbrakeForce: 60,
	idleParkingBrake: 15,
	idleBrakeMaxSpeed: 1.0,
} as const;

export interface GTAControls {
	forward: number;
	steer: number;
	handbrake: boolean;
}

export interface GTAWheelIndices {
	front: number[];
	rear: number[];
}

function clamp(v: number, min: number, max: number): number {
	return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

/**
 * Pure GTA SA tire grip resolver:
 * - Front wheels always maintain 2.45 grip.
 * - Rear wheels maintain 2.35 grip, dropping to 1.15 while handbrake drifting
 *   above 6 m/s, snapping immediately back to 2.35 upon release.
 */
export function resolveGtaTireFriction(
	isFront: boolean,
	handbrake: boolean,
	speedMs: number
): number {
	if (isFront) return GTA_HANDLING.frontFriction;
	return handbrake && Math.abs(speedMs) > GTA_HANDLING.driftMinSpeed
		? GTA_HANDLING.rearFrictionBrakeDrift
		: GTA_HANDLING.rearFrictionGrip;
}

/**
 * Speed-sensitive steering: sharp at low speed (0.52 rad), smooth at high speed (0.18 rad).
 * steer: +1 = left, -1 = right, 0 = centered.
 */
export function computeSpeedSensitiveSteer(steer: number, speedMs: number): number {
	if (steer === 0) return 0;
	const t = clamp(Math.abs(speedMs) / GTA_HANDLING.steerSpeedScale, 0, 1);
	const maxSteer = lerp(GTA_HANDLING.maxSteerLowSpeed, GTA_HANDLING.maxSteerHighSpeed, t);
	return steer * maxSteer;
}
