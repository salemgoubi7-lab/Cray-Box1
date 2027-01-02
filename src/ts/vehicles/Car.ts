import * as CANNON from 'cannon';
import * as THREE from 'three';

import { Vehicle } from './Vehicle';
import { IControllable } from '../interfaces/IControllable';
import { KeyBinding } from '../core/KeyBinding';
import { World } from '../world/World';
import { EntityType } from '../enums/EntityType';
import { CollisionGroups } from '../enums/CollisionGroups';
import { getSharedCannonMaterial } from '../physics/SharedPhysicsMaterials';

import {
	GTA_HANDLING,
	GTAControls,
	GTAWheelIndices,
	computeSpeedSensitiveSteer,
	resolveGtaTireFriction,
} from './gtaHandling';

export { GTA_HANDLING, computeSpeedSensitiveSteer, resolveGtaTireFriction };

// Pre-allocated scratch vectors to keep the physics step allocation-free at 70+ FPS
const _upVec = new CANNON.Vec3(0, 1, 0);
const _fwdVec = new CANNON.Vec3(0, 0, 1);
const _worldUp = new CANNON.Vec3();
const _worldFwd = new CANNON.Vec3();
const _rollCorrection = new CANNON.Vec3();
const _roadNormal = new THREE.Vector3();
const _roadUp = new THREE.Vector3(0, 1, 0);
const _roadQuat = new THREE.Quaternion();
const _defaultWheelIndices: GTAWheelIndices = { front: [0, 1], rear: [2, 3] };

// Single tangent road-support box dimensions per car (covers all 4 tires + left/right door exit space)
const ROAD_PATCH_HALF_X = 2.8;
const ROAD_PATCH_HALF_Y = 0.45;
const ROAD_PATCH_HALF_Z = 4.0;
const ROAD_PATCH_HIDDEN_Y = -9999;
const ROAD_SAMPLE_OFF_FWD = 1.8;
const ROAD_SAMPLE_OFF_SIDE = 1.0;

/**
 * Per-frame GTA San Andreas vehicle physics update:
 * A) Anti-roll bar & upright stabilizer torque
 * B) Speed-sensitive steering (0.52 rad low speed -> 0.18 rad high speed)
 * C) Acceleration & top speed cap (4800 force, ~150 km/h)
 * D) Handbrake drift (rear grip 1.15 + rear brake 28 above 6 m/s; instant grip restore on release)
 *
 * Note: Sketchbook's car.glb faces +Z while Cannon.js's RaycastVehicle forwardWS
 * points along -Z (with indexUpAxis=1, indexRightAxis=0), so positive forward
 * throttle applies negative engineForce. Pass engineForceSign = 1 for standard
 * -Z-forward meshes.
 */
export function updateGTAVehiclePhysics(
	vehicle: CANNON.RaycastVehicle,
	controls: GTAControls,
	_dt: number,
	wheelIndices: GTAWheelIndices = _defaultWheelIndices,
	engineForceSign: 1 | -1 = -1
): boolean
{
	const chassisBody = vehicle.chassisBody;
	const speed = chassisBody.velocity.length();

	// A) Anti-Roll Bar & Upright Stabilizer (Guarantees car stays planted on 4 wheels)
	chassisBody.vectorToWorldFrame(_upVec, _worldUp);
	if (_worldUp.y > GTA_HANDLING.antiRollMinUpY) {
		_rollCorrection.set(
			_worldUp.z * -GTA_HANDLING.antiRollTorque,
			0,
			_worldUp.x * GTA_HANDLING.antiRollTorque
		);
		// cannon.js 0.6.2 integrates body.torque directly (no applyTorque method)
		chassisBody.torque.vadd(_rollCorrection, chassisBody.torque);
	}

	// B) Speed-Sensitive Steering (Smooth at high speed, sharp at low speed)
	const maxSteer = THREE.MathUtils.lerp(
		GTA_HANDLING.maxSteerLowSpeed,
		GTA_HANDLING.maxSteerHighSpeed,
		Math.min(speed / GTA_HANDLING.steerSpeedScale, 1)
	);
	const targetSteer = controls.steer * maxSteer;
	const frontIndices = wheelIndices.front;
	const rearIndices = wheelIndices.rear;

	for (let i = 0; i < frontIndices.length; i++) {
		vehicle.setSteeringValue(targetSteer, frontIndices[i]);
	}

	// C) GTA San Andreas Acceleration & Top Speed
	chassisBody.vectorToWorldFrame(_fwdVec, _worldFwd);
	const signedFwdSpeed = chassisBody.velocity.dot(_worldFwd) * (engineForceSign === -1 ? 1 : -1);
	const hasThrottleInput = controls.forward !== 0;
	let allowDrive = false;
	if (controls.forward > 0) {
		allowDrive = signedFwdSpeed < GTA_HANDLING.maxSpeed;
	} else if (controls.forward < 0) {
		allowDrive = signedFwdSpeed > -GTA_HANDLING.reverseMaxSpeed;
	}
	const engineForce = allowDrive
		? controls.forward * GTA_HANDLING.engineForce * engineForceSign
		: 0;

	if (!hasThrottleInput) {
		// Explicitly zero engine force on ALL wheels when neither Forward nor Reverse is pressed
		for (let i = 0; i < vehicle.wheelInfos.length; i++) {
			vehicle.applyEngineForce(0, i);
		}
	} else {
		for (let i = 0; i < frontIndices.length; i++) {
			vehicle.applyEngineForce(0, frontIndices[i]);
		}
		for (let i = 0; i < rearIndices.length; i++) {
			vehicle.applyEngineForce(engineForce, rearIndices[i]);
		}
	}

	// D) Handbrake Drift (`فرامل` Button) & Idle Parking Brake
	const isDrifting = controls.handbrake && speed > GTA_HANDLING.driftMinSpeed;
	if (isDrifting) {
		// Drop rear grip slightly for controlled GTA drift, keep front grip planted
		for (let i = 0; i < frontIndices.length; i++) {
			const idx = frontIndices[i];
			if (vehicle.wheelInfos[idx]) {
				vehicle.wheelInfos[idx].frictionSlip = GTA_HANDLING.frontFriction;
			}
			vehicle.setBrake(0, idx);
		}
		for (let i = 0; i < rearIndices.length; i++) {
			const idx = rearIndices[i];
			if (vehicle.wheelInfos[idx]) {
				vehicle.wheelInfos[idx].frictionSlip = GTA_HANDLING.rearFrictionBrakeDrift;
			}
			vehicle.setBrake(GTA_HANDLING.driftBrakeForce, idx);
		}
	} else {
		// Restore full balanced grip immediately upon release; apply gentle parking brake when stopped
		const brakeForce = controls.handbrake
			? GTA_HANDLING.handbrakeForce
			: (!hasThrottleInput && speed < GTA_HANDLING.idleBrakeMaxSpeed
				? GTA_HANDLING.idleParkingBrake
				: 0);
		for (let i = 0; i < frontIndices.length; i++) {
			const idx = frontIndices[i];
			if (vehicle.wheelInfos[idx]) {
				vehicle.wheelInfos[idx].frictionSlip = GTA_HANDLING.frontFriction;
			}
			vehicle.setBrake(brakeForce, idx);
		}
		for (let i = 0; i < rearIndices.length; i++) {
			const idx = rearIndices[i];
			if (vehicle.wheelInfos[idx]) {
				vehicle.wheelInfos[idx].frictionSlip = GTA_HANDLING.rearFrictionGrip;
			}
			vehicle.setBrake(brakeForce, idx);
		}
	}

	return isDrifting;
}

const MAX_SKIDS = 240;
const SKID_HALF_WIDTH = 0.14;
const SKID_Y_OFFSET = 0.045;
const MAX_SMOKE = 48;
const SMOKE_HIDDEN_Y = -9999;

interface WheelSkidState {
	valid: boolean;
	x: number;
	y: number;
	z: number;
}

interface SmokeParticleState {
	active: boolean;
	x: number;
	y: number;
	z: number;
	vx: number;
	vy: number;
	vz: number;
	age: number;
	life: number;
}

function createSoftSmokeTexture(): THREE.CanvasTexture | null {
	if (typeof document === 'undefined') return null;
	const size = 64;
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;

	const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
	grad.addColorStop(0, 'rgba(245, 246, 248, 0.90)');
	grad.addColorStop(0.45, 'rgba(235, 238, 242, 0.45)');
	grad.addColorStop(1, 'rgba(235, 238, 242, 0.0)');
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, size, size);

	const tex = new THREE.CanvasTexture(canvas);
	tex.needsUpdate = true;
	return tex;
}

export class Car extends Vehicle implements IControllable
{
	public entityType: EntityType = EntityType.Car;
	public drive: string = 'rwd';
	get speed(): number {
		return this._speed;
	}
	private _speed: number = 0;

	private steeringWheel: THREE.Object3D;
	private currentSteerAngle: number = 0;
	private wheelIndices: GTAWheelIndices = { front: [], rear: [] };

	// Controlled handbrake drift state & pooled tire VFX (2 draw calls total, zero per-frame allocations)
	private isBrakeDrifting: boolean = false;
	private roadSupportBody: CANNON.Body | null = null;
	private roadSupportActive: boolean = false;
	private skidMesh: THREE.Mesh | null = null;
	private skidGeom: THREE.BufferGeometry | null = null;
	private skidMat: THREE.MeshBasicMaterial | null = null;
	private skidPositions: Float32Array | null = null;
	private skidCursor: number = 0;
	private rearSkidPrev: WheelSkidState[] = [];

	private smokePoints: THREE.Points | null = null;
	private smokeGeom: THREE.BufferGeometry | null = null;
	private smokeMat: THREE.PointsMaterial | null = null;
	private smokeTex: THREE.CanvasTexture | null = null;
	private smokePositions: Float32Array | null = null;
	private smokeStates: SmokeParticleState[] = [];
	private smokeCursor: number = 0;
	private smokeEmitAccum: number = 0;

	constructor(gltf: any)
	{
		// 2. GTA San Andreas suspension & tire options
		const wheelOptions = {
			radius: GTA_HANDLING.wheelRadius,
			directionLocal: new CANNON.Vec3(0, -1, 0),
			suspensionStiffness: GTA_HANDLING.suspensionStiffness,
			suspensionRestLength: GTA_HANDLING.suspensionRestLength,
			frictionSlip: GTA_HANDLING.frictionSlip,
			dampingRelaxation: GTA_HANDLING.dampingRelaxation,
			dampingCompression: GTA_HANDLING.dampingCompression,
			maxSuspensionForce: GTA_HANDLING.maxSuspensionForce,
			rollInfluence: GTA_HANDLING.rollInfluence,
			axleLocal: new CANNON.Vec3(-1, 0, 0),
			chassisConnectionPointLocal: new CANNON.Vec3(1, 0, 1),
			maxSuspensionTravel: GTA_HANDLING.maxSuspensionTravel,
			customSlidingRotationalSpeed: GTA_HANDLING.customSlidingRotationalSpeed,
			useCustomSlidingRotationalSpeed: GTA_HANDLING.useCustomSlidingRotationalSpeed,
		};

		super(gltf, wheelOptions);

		// 1. Lower center of mass & heavy chassis (prevents tipping on 2 wheels)
		// Replace GLB-authored shapes so the physical COM sits low near the floor.
		const chassisBody = this.rayCastVehicle.chassisBody;
		chassisBody.shapes.length = 0;
		chassisBody.shapeOffsets.length = 0;
		chassisBody.shapeOrientations.length = 0;
		const chassisShape = new CANNON.Box(
			new CANNON.Vec3(
				GTA_HANDLING.chassisHalfExtents.x,
				GTA_HANDLING.chassisHalfExtents.y,
				GTA_HANDLING.chassisHalfExtents.z
			)
		);
		chassisShape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
		chassisBody.addShape(
			chassisShape,
			new CANNON.Vec3(0, GTA_HANDLING.chassisOffsetY, GTA_HANDLING.chassisOffsetZ)
		);
		chassisBody.mass = GTA_HANDLING.chassisMass;
		chassisBody.angularDamping = GTA_HANDLING.angularDamping;
		chassisBody.linearDamping = GTA_HANDLING.linearDamping;
		chassisBody.updateMassProperties();

		// Map front/rear wheel indices from GLB metadata (car.glb orders wheels [FL, RL, FR, RR])
		this.wheelIndices = { front: [], rear: [] };
		this.wheels.forEach((wheel) => {
			if (wheel.steering) {
				this.wheelIndices.front.push(wheel.rayCastWheelInfoIndex);
			} else {
				this.wheelIndices.rear.push(wheel.rayCastWheelInfoIndex);
				this.rearSkidPrev.push({ valid: false, x: 0, y: 0, z: 0 });
			}
		});

		this.readCarData(gltf);

		this.collision.preStep = (body: CANNON.Body) => { this.physicsPreStep(body); };

		this.actions = {
			'throttle': new KeyBinding('KeyW'),
			'reverse': new KeyBinding('KeyS'),
			'brake': new KeyBinding('Space'),
			'left': new KeyBinding('KeyA'),
			'right': new KeyBinding('KeyD'),
			'exitVehicle': new KeyBinding('KeyF'),
			'seat_switch': new KeyBinding('KeyX'),
			'view': new KeyBinding('KeyV'),
		};
	}

	private initTireVfx(world: World): void
	{
		if (typeof document === 'undefined' || !world.graphicsWorld) return;
		this.disposeTireVfx(world);

		const posArr = new Float32Array(MAX_SKIDS * 4 * 3);
		const indices = new Uint16Array(MAX_SKIDS * 6);
		for (let i = 0; i < MAX_SKIDS; i += 1) {
			const v = i * 4;
			const k = i * 6;
			indices[k] = v;
			indices[k + 1] = v + 1;
			indices[k + 2] = v + 2;
			indices[k + 3] = v;
			indices[k + 4] = v + 2;
			indices[k + 5] = v + 3;
		}
		const skidGeom = new THREE.BufferGeometry();
		skidGeom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
		skidGeom.setIndex(new THREE.BufferAttribute(indices, 1));
		const skidMat = new THREE.MeshBasicMaterial({
			color: 0x141414,
			transparent: true,
			opacity: 0.42,
			depthWrite: false,
			side: THREE.DoubleSide,
			polygonOffset: true,
			polygonOffsetFactor: -4,
			polygonOffsetUnits: -4,
		});
		const skidMesh = new THREE.Mesh(skidGeom, skidMat);
		skidMesh.name = 'CarTireSkidMarks';
		skidMesh.frustumCulled = false;
		world.graphicsWorld.add(skidMesh);

		this.skidGeom = skidGeom;
		this.skidMat = skidMat;
		this.skidMesh = skidMesh;
		this.skidPositions = posArr;
		this.skidCursor = 0;
		for (const s of this.rearSkidPrev) s.valid = false;

		const smokeArr = new Float32Array(MAX_SMOKE * 3);
		const states: SmokeParticleState[] = [];
		for (let i = 0; i < MAX_SMOKE; i += 1) {
			smokeArr[i * 3 + 1] = SMOKE_HIDDEN_Y;
			states.push({
				active: false,
				x: 0, y: SMOKE_HIDDEN_Y, z: 0,
				vx: 0, vy: 0, vz: 0,
				age: 0, life: 0.75,
			});
		}
		const smokeGeom = new THREE.BufferGeometry();
		smokeGeom.setAttribute('position', new THREE.BufferAttribute(smokeArr, 3));
		const smokeTex = createSoftSmokeTexture();
		const smokeMat = new THREE.PointsMaterial({
			map: smokeTex || undefined,
			color: 0xf2f4f7,
			size: 1.75,
			sizeAttenuation: true,
			transparent: true,
			opacity: 0.36,
			depthWrite: false,
		});
		const smokePoints = new THREE.Points(smokeGeom, smokeMat);
		smokePoints.name = 'CarTireSmoke';
		smokePoints.frustumCulled = false;
		world.graphicsWorld.add(smokePoints);

		this.smokeGeom = smokeGeom;
		this.smokeMat = smokeMat;
		this.smokeTex = smokeTex;
		this.smokePoints = smokePoints;
		this.smokePositions = smokeArr;
		this.smokeStates = states;
		this.smokeCursor = 0;
		this.smokeEmitAccum = 0;
	}

	private disposeTireVfx(world?: World): void
	{
		if (this.skidMesh) {
			if (world?.graphicsWorld) world.graphicsWorld.remove(this.skidMesh);
			else this.skidMesh.parent?.remove(this.skidMesh);
			this.skidMesh = null;
		}
		this.skidGeom?.dispose();
		this.skidGeom = null;
		this.skidMat?.dispose();
		this.skidMat = null;
		this.skidPositions = null;

		if (this.smokePoints) {
			if (world?.graphicsWorld) world.graphicsWorld.remove(this.smokePoints);
			else this.smokePoints.parent?.remove(this.smokePoints);
			this.smokePoints = null;
		}
		this.smokeGeom?.dispose();
		this.smokeGeom = null;
		this.smokeMat?.dispose();
		this.smokeMat = null;
		this.smokeTex?.dispose();
		this.smokeTex = null;
		this.smokePositions = null;
		this.smokeStates = [];
	}

	private initRoadSupportPatch(world: World): void
	{
		if (!world.physicsWorld) return;
		this.disposeRoadSupportPatch(world);
		const shape = new CANNON.Box(
			new CANNON.Vec3(ROAD_PATCH_HALF_X, ROAD_PATCH_HALF_Y, ROAD_PATCH_HALF_Z)
		);
		shape.collisionFilterGroup = CollisionGroups.Default;
		shape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
		const body = new CANNON.Body({
			mass: 0,
			material: getSharedCannonMaterial('groundMat', 0.45),
		});
		body.addShape(shape);
		body.position.set(0, ROAD_PATCH_HIDDEN_Y, 0);
		body.computeAABB();
		world.physicsWorld.addBody(body);
		this.roadSupportBody = body;
		this.roadSupportActive = false;
	}

	private disposeRoadSupportPatch(world?: World): void
	{
		if (!this.roadSupportBody) return;
		const pw = world?.physicsWorld ?? this.world?.physicsWorld;
		if (pw) {
			try {
				if (typeof pw.removeBody === 'function') pw.removeBody(this.roadSupportBody);
				else pw.remove(this.roadSupportBody);
			} catch { /* safe cleanup */ }
		}
		this.roadSupportBody = null;
		this.roadSupportActive = false;
	}

	private hideRoadSupportPatch(): void
	{
		if (!this.roadSupportBody || !this.roadSupportActive) return;
		this.roadSupportBody.position.set(0, ROAD_PATCH_HIDDEN_Y, 0);
		this.roadSupportBody.computeAABB();
		this.roadSupportActive = false;
	}

	/**
	 * Aligns the single reusable Box collider flush beneath the exact visual asphalt surface
	 * so RaycastVehicle tires keep true physical contact on roads between 128x128 Heightfield
	 * vertices with zero sinking and ~0.002 ms per physics step (zero allocations).
	 */
	private updateRoadSupportPatch(body: CANNON.Body): void
	{
		const patch = this.roadSupportBody;
		if (!patch || !this.world || typeof this.world.getRoadSurfaceHeightAt !== 'function') {
			return;
		}
		const cx = body.position.x;
		const cz = body.position.z;

		// Horizontal car forward & right axes
		let fx = _worldFwd.x;
		let fz = _worldFwd.z;
		const fLen = Math.hypot(fx, fz);
		if (fLen < 1e-4) {
			fx = 0;
			fz = 1;
		} else {
			fx /= fLen;
			fz /= fLen;
		}
		const rx = -fz;
		const rz = fx;

		const hC = this.world.getRoadSurfaceHeightAt(cx, cz);
		const hF = this.world.getRoadSurfaceHeightAt(cx + fx * ROAD_SAMPLE_OFF_FWD, cz + fz * ROAD_SAMPLE_OFF_FWD);
		const hB = this.world.getRoadSurfaceHeightAt(cx - fx * ROAD_SAMPLE_OFF_FWD, cz - fz * ROAD_SAMPLE_OFF_FWD);
		const hR = this.world.getRoadSurfaceHeightAt(cx + rx * ROAD_SAMPLE_OFF_SIDE, cz + rz * ROAD_SAMPLE_OFF_SIDE);
		const hL = this.world.getRoadSurfaceHeightAt(cx - rx * ROAD_SAMPLE_OFF_SIDE, cz - rz * ROAD_SAMPLE_OFF_SIDE);

		let validCount = 0;
		let sumY = 0;
		if (hC > -Infinity) { validCount++; sumY += hC; }
		if (hF > -Infinity) { validCount++; sumY += hF; }
		if (hB > -Infinity) { validCount++; sumY += hB; }
		if (hR > -Infinity) { validCount++; sumY += hR; }
		if (hL > -Infinity) { validCount++; sumY += hL; }

		if (hC === -Infinity && validCount < 2) {
			this.hideRoadSupportPatch();
			return;
		}

		const centerY = hC > -Infinity ? hC : sumY / validCount;

		// Forward & lateral slope tangents (fallback cleanly when a sample leaves the road edge)
		const df = (hF > -Infinity ? hF : centerY) - (hB > -Infinity ? hB : centerY);
		const spanF = (hF > -Infinity && hB > -Infinity) ? ROAD_SAMPLE_OFF_FWD * 2 : ROAD_SAMPLE_OFF_FWD;
		const dr = (hR > -Infinity ? hR : centerY) - (hL > -Infinity ? hL : centerY);
		const spanR = (hR > -Infinity && hL > -Infinity) ? ROAD_SAMPLE_OFF_SIDE * 2 : ROAD_SAMPLE_OFF_SIDE;

		const slopeF = Math.max(-0.55, Math.min(0.55, df / spanF));
		const slopeR = Math.max(-0.55, Math.min(0.55, dr / spanR));

		// Road plane normal = up - fx*slopeF - rx*slopeR (normalized)
		_roadNormal.set(-(fx * slopeF + rx * slopeR), 1, -(fz * slopeF + rz * slopeR)).normalize();
		if (_roadNormal.y < 0.72) {
			_roadNormal.y = 0.72;
			_roadNormal.normalize();
		}

		_roadQuat.setFromUnitVectors(_roadUp, _roadNormal);
		patch.quaternion.set(_roadQuat.x, _roadQuat.y, _roadQuat.z, _roadQuat.w);

		// Position Box so its TOP face sits precisely at (cx, centerY, cz)
		patch.position.set(
			cx - _roadNormal.x * ROAD_PATCH_HALF_Y,
			centerY - _roadNormal.y * ROAD_PATCH_HALF_Y,
			cz - _roadNormal.z * ROAD_PATCH_HALF_Y
		);
		patch.computeAABB();
		this.roadSupportActive = true;

		// Anti-sink safeguard: if the car rolls/spawns from a lower 128x128 Heightfield cell onto
		// a raised road deck, lift the chassis cleanly onto the top of the asphalt patch so it
		// can never get trapped underneath the road.
		const minChassisY = centerY + Math.max(0.32, this.getGroundClearance() * 0.52);
		if (body.position.y < minChassisY) {
			const jump = minChassisY - body.position.y;
			body.position.y = minChassisY;
			if (jump > 0.35) {
				body.previousPosition.y = minChassisY;
				body.interpolatedPosition.y = minChassisY;
			}
			if (body.velocity.y < 0) body.velocity.y = 0;
		}
	}

	public setPosition(x: number, y: number, z: number): void
	{
		super.setPosition(x, y, z);
		if (this.roadSupportBody) {
			this.collision.vectorToWorldFrame(_fwdVec, _worldFwd);
			this.updateRoadSupportPatch(this.collision);
		}
	}

	public addToWorld(world: World): void
	{
		super.addToWorld(world);
		this.initRoadSupportPatch(world);
		this.initTireVfx(world);
	}

	public removeFromWorld(world: World): void
	{
		this.disposeRoadSupportPatch(world);
		this.disposeTireVfx(world);
		super.removeFromWorld(world);
	}

	private stampSkidQuad(prev: WheelSkidState, cx: number, cy: number, cz: number): void
	{
		if (!this.skidPositions || !this.skidGeom) return;
		const dx = cx - prev.x;
		const dz = cz - prev.z;
		const dist = Math.hypot(dx, dz);
		if (dist < 0.08 || dist > 3.0) return;

		const rx = (-dz / dist) * SKID_HALF_WIDTH;
		const rz = (dx / dist) * SKID_HALF_WIDTH;
		const base = this.skidCursor * 4 * 3;
		const p = this.skidPositions;

		p[base] = prev.x - rx;     p[base + 1] = prev.y; p[base + 2] = prev.z - rz;
		p[base + 3] = prev.x + rx; p[base + 4] = prev.y; p[base + 5] = prev.z + rz;
		p[base + 6] = cx + rx;     p[base + 7] = cy;     p[base + 8] = cz + rz;
		p[base + 9] = cx - rx;     p[base + 10] = cy;    p[base + 11] = cz - rz;

		this.skidCursor = (this.skidCursor + 1) % MAX_SKIDS;
		(this.skidGeom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
	}

	private emitSmokePuff(x: number, y: number, z: number): void
	{
		if (!this.smokePositions || !this.smokeGeom || this.smokeStates.length === 0) return;
		const s = this.smokeStates[this.smokeCursor];
		s.active = true;
		s.x = x + (Math.random() - 0.5) * 0.22;
		s.y = y + 0.16;
		s.z = z + (Math.random() - 0.5) * 0.22;
		s.vx = (Math.random() - 0.5) * 0.9;
		s.vy = 0.8 + Math.random() * 0.7;
		s.vz = (Math.random() - 0.5) * 0.9;
		s.age = 0;
		s.life = 0.55 + Math.random() * 0.35;

		this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
	}

	private updateTireVfx(timeStep: number): void
	{
		if (!this.skidGeom && !this.smokeGeom) return;

		const shouldEmit =
			this.isBrakeDrifting &&
			this.rayCastVehicle.numWheelsOnGround >= 2;
		this.smokeEmitAccum += timeStep;
		const emitSmokeNow = shouldEmit && this.smokeEmitAccum >= 0.04;
		if (emitSmokeNow) this.smokeEmitAccum = 0;

		let rearIdx = 0;
		for (let i = 0; i < this.wheels.length; i += 1) {
			const wheel = this.wheels[i];
			if (wheel.steering) continue;
			const prev = this.rearSkidPrev[rearIdx++];
			if (!prev) continue;

			const info = this.rayCastVehicle.wheelInfos[wheel.rayCastWheelInfoIndex];
			const contact = info && info.isInContact && info.raycastResult && info.raycastResult.hitPointWorld;
			if (shouldEmit && contact) {
				const cx = contact.x;
				const cy = contact.y + SKID_Y_OFFSET;
				const cz = contact.z;
				if (prev.valid) {
					this.stampSkidQuad(prev, cx, cy, cz);
				}
				prev.valid = true;
				prev.x = cx;
				prev.y = cy;
				prev.z = cz;

				if (emitSmokeNow) {
					this.emitSmokePuff(cx, contact.y, cz);
				}
			} else {
				prev.valid = false;
			}
		}

		if (this.smokePositions && this.smokeGeom) {
			let dirty = false;
			const arr = this.smokePositions;
			for (let i = 0; i < this.smokeStates.length; i += 1) {
				const s = this.smokeStates[i];
				if (!s.active) continue;
				s.age += timeStep;
				dirty = true;
				if (s.age >= s.life) {
					s.active = false;
					arr[i * 3 + 1] = SMOKE_HIDDEN_Y;
					continue;
				}
				const drag = Math.exp(-1.4 * timeStep);
				s.vx *= drag;
				s.vz *= drag;
				s.x += s.vx * timeStep;
				s.y += s.vy * timeStep;
				s.z += s.vz * timeStep;
				arr[i * 3] = s.x;
				arr[i * 3 + 1] = s.y;
				arr[i * 3 + 2] = s.z;
			}
			if (dirty) {
				(this.smokeGeom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
			}
		}
	}

	public noDirectionPressed(): boolean
	{
		return (
			!this.actions.throttle.isPressed &&
			!this.actions.reverse.isPressed &&
			!this.actions.left.isPressed &&
			!this.actions.right.isPressed
		);
	}

	private isInDeepWater(): boolean
	{
		const seaLevel = this.world && typeof this.world.waterLevel === 'number'
			? this.world.waterLevel
			: 0;
		const terrainY = this.world && typeof this.world.getTerrainHeightAt === 'function'
			? this.world.getTerrainHeightAt(this.collision.position.x, this.collision.position.z)
			: 0;
		return terrainY < seaLevel - 0.8 && this.collision.position.y < seaLevel + 0.5;
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		// Deep-water handling: cut engine acceleration and apply gradual drag (ignore bridges above water)
		if (this.isInDeepWater())
		{
			this.applyEngineForce(0);
			const linearDrag = Math.exp(-2.8 * timeStep);
			const verticalDrag = Math.exp(-1.5 * timeStep);
			const angularDrag = Math.exp(-2.0 * timeStep);
			this.collision.velocity.x *= linearDrag;
			this.collision.velocity.z *= linearDrag;
			this.collision.velocity.y *= verticalDrag;
			this.collision.angularVelocity.x *= angularDrag;
			this.collision.angularVelocity.y *= angularDrag;
			this.collision.angularVelocity.z *= angularDrag;
		}

		// Mirror current wheel steering angle onto the interior steering wheel mesh
		const firstFrontIdx = this.wheelIndices.front[0];
		if (firstFrontIdx !== undefined && this.rayCastVehicle.wheelInfos[firstFrontIdx]) {
			this.currentSteerAngle = this.rayCastVehicle.wheelInfos[firstFrontIdx].steering;
		}
		if (this.steeringWheel !== undefined) {
			this.steeringWheel.rotation.z = -this.currentSteerAngle * 2;
		}

		// Update pooled skid marks & tire smoke
		this.updateTireVfx(timeStep);
	}

	public physicsPreStep(body: CANNON.Body): void
	{
		// Measure signed forward speed (+Z is car front)
		body.vectorToWorldFrame(_fwdVec, _worldFwd);
		this._speed = body.velocity.dot(_worldFwd);

		// Keep reusable single-box road collider flush with exact visual asphalt beneath all 4 wheels
		this.updateRoadSupportPatch(body);

		// Read current player controls
		const rawForward =
			(this.actions.throttle.isPressed ? 1 : 0) -
			(this.actions.reverse.isPressed ? 1 : 0);
		const forward = this.isInDeepWater() ? 0 : rawForward;
		const steer =
			(this.actions.left.isPressed ? 1 : 0) -
			(this.actions.right.isPressed ? 1 : 0);
		const handbrake = this.actions.brake.isPressed;

		// 3. Per-frame GTA San Andreas physics loop (zero old overrides)
		const dt = this.world && typeof this.world.physicsFrameTime === 'number'
			? this.world.physicsFrameTime
			: 1 / 60;
		this.isBrakeDrifting = updateGTAVehiclePhysics(
			this.rayCastVehicle,
			{ forward, steer, handbrake },
			dt,
			this.wheelIndices,
			-1
		);

		// Update doors
		this.seats.forEach((seat) => {
			seat.door?.preStepCallback();
		});
	}

	public onInputChange(): void
	{
		super.onInputChange();

		if (this.actions.exitVehicle.justPressed && this.controllingCharacter !== undefined)
		{
			this.forceCharacterOut();
		}
		if (this.actions.view.justPressed)
		{
			this.toggleFirstPersonView();
		}
	}

	public inputReceiverInit(): void
	{
		super.inputReceiverInit();

		this.world.updateControls([
			{
				keys: ['W', 'S'],
				desc: 'Accelerate, Brake / Reverse'
			},
			{
				keys: ['A', 'D'],
				desc: 'Steering'
			},
			{
				keys: ['Space'],
				desc: 'Handbrake / Drift'
			},
			{
				keys: ['V'],
				desc: 'View select'
			},
			{
				keys: ['F'],
				desc: 'Exit vehicle'
			},
			{
				keys: ['Shift', '+', 'R'],
				desc: 'Respawn'
			},
			{
				keys: ['Shift', '+', 'C'],
				desc: 'Free camera'
			},
		]);
	}

	public readCarData(gltf: any): void
	{
		gltf.scene.traverse((child: THREE.Object3D) => {
			if (child.hasOwnProperty('userData'))
			{
				if (child.userData.hasOwnProperty('data'))
				{
					if (child.userData.data === 'steering_wheel')
					{
						this.steeringWheel = child;
					}
				}
			}
		});
	}
}