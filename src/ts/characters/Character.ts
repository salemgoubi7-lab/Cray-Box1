import * as THREE from 'three';
import * as CANNON from 'cannon';
import * as _ from 'lodash';
import * as Utils from '../core/FunctionLibrary';

import { KeyBinding } from '../core/KeyBinding';
import { VectorSpringSimulator } from '../physics/spring_simulation/VectorSpringSimulator';
import { RelativeSpringSimulator } from '../physics/spring_simulation/RelativeSpringSimulator';
import { Idle } from './character_states/Idle';
import { Walk } from './character_states/Walk';
import { EnteringVehicle } from './character_states/vehicles/EnteringVehicle';
import { ExitingAirplane } from './character_states/vehicles/ExitingAirplane';
import { ExitingVehicle } from './character_states/vehicles/ExitingVehicle';
import { OpenVehicleDoor as OpenVehicleDoor } from './character_states/vehicles/OpenVehicleDoor';
import { Driving } from './character_states/vehicles/Driving';
import { ICharacterAI } from '../interfaces/ICharacterAI';
import { World } from '../world/World';
import { IControllable } from '../interfaces/IControllable';
import { ICharacterState } from '../interfaces/ICharacterState';
import { IWorldEntity } from '../interfaces/IWorldEntity';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Vehicle } from '../vehicles/Vehicle';
import { CollisionGroups } from '../enums/CollisionGroups';
import { CapsuleCollider } from '../physics/colliders/CapsuleCollider';
import { VehicleEntryInstance } from './VehicleEntryInstance';
import { SeatType } from '../enums/SeatType';
import { GroundImpactData } from './GroundImpactData';
import { ClosestObjectFinder } from '../core/ClosestObjectFinder';
import { Object3D } from 'three';
import { EntityType } from '../enums/EntityType';
import { ContactShadow } from './ContactShadow';

const _charUp = new THREE.Vector3(0, 1, 0);
const _charNewPos = new THREE.Vector3();
const _charSimVel = new THREE.Vector3();
const _charArcadeVel = new THREE.Vector3();
const _charNewVel = new THREE.Vector3();
const _charGlobalTarget = new THREE.Vector3();
const _charAddVel = new THREE.Vector3();
const _charNormal = new THREE.Vector3();
const _charSlopeQuat = new THREE.Quaternion();
const _charSlopeMat = new THREE.Matrix4();
const _charRayStart = new CANNON.Vec3();
const _charRayEnd = new CANNON.Vec3();
const _charPointVel = new CANNON.Vec3();
const _charJumpAdd = new CANNON.Vec3();
const _charRayOptions = {
	collisionFilterMask: CollisionGroups.Default,
	skipBackfaces: true
};
const _stepRayStart = new CANNON.Vec3();
const _stepRayEnd = new CANNON.Vec3();
const _charLookVec = new THREE.Vector3();
const _charLocalDir = new THREE.Vector3();
const _charFlatView = new THREE.Vector3();
const _charWorldPos = new THREE.Vector3();
const _charLocalPos = new THREE.Vector3();
const _charLocalEntry = new THREE.Vector3();
const _charExitPos = new THREE.Vector3();

export class Character extends THREE.Object3D implements IWorldEntity
{
	public updateOrder: number = 1;
	public entityType: EntityType = EntityType.Character;

	public height: number = 0;
	public tiltContainer: THREE.Group;
	public modelContainer: THREE.Group;
	public materials: THREE.Material[] = [];
	public mixer: THREE.AnimationMixer;
	public animations: any[] = [];

	// Movement
	public acceleration: THREE.Vector3 = new THREE.Vector3();
	public velocity: THREE.Vector3 = new THREE.Vector3();
	public arcadeVelocityInfluence: THREE.Vector3 = new THREE.Vector3();
	public velocityTarget: THREE.Vector3 = new THREE.Vector3();
	public arcadeVelocityIsAdditive: boolean = false;

	public defaultVelocitySimulatorDamping: number = 0.8;
	public defaultVelocitySimulatorMass: number = 50;
	public velocitySimulator: VectorSpringSimulator;
	public moveSpeed: number = 4;
	public angularVelocity: number = 0;
	public orientation: THREE.Vector3 = new THREE.Vector3(0, 0, 1);
	public orientationTarget: THREE.Vector3 = new THREE.Vector3(0, 0, 1);
	public defaultRotationSimulatorDamping: number = 0.5;
	public defaultRotationSimulatorMass: number = 10;
	public rotationSimulator: RelativeSpringSimulator;
	public viewVector: THREE.Vector3;
	public actions: { [action: string]: KeyBinding };
	public characterCapsule: CapsuleCollider;
	
	// Ray casting
	public rayResult: CANNON.RaycastResult = new CANNON.RaycastResult();
	public rayHasHit: boolean = false;
	public rayCastLength: number = 0.57;
	public raySafeOffset: number = 0.03;
	public maxSlopeAngle: number = Math.PI * 0.31; // ~55.8 deg walkable hill slope limit
	public groundSnapMargin: number = 0.18; // keeps feet locked on steep uphill/downhill slopes
	public wantsToJump: boolean = false;
	public initJumpSpeed: number = -1;
	public groundImpactData: GroundImpactData = new GroundImpactData();
	public isInWater: boolean = false;
	public raycastBox: THREE.Mesh;

	// Sidewalk / porch step-up (rays ahead of the feet, climbs anything <= stepHeight)
	public stepHeight: number = 0.26;
	public stepProbeDistance: number = 0.42;
	public stepOffsetY: number = 0;
	/** True while the step probe is riding a stair tread (bodies flagged by PrefabManager). */
	public stepIsStair: boolean = false;
	/** True while the feet stand on a stair body; exposed for QA and the HUD. */
	public onStairs: boolean = false;
	private stepRayResult: CANNON.RaycastResult = new CANNON.RaycastResult();
	private stepTargetY: number = -Infinity;
	public contactShadow: ContactShadow;
	
	public world: World;
	public charState: ICharacterState;
	public behaviour: ICharacterAI;
	
	// Vehicles
	public controlledObject: IControllable;
	public occupyingSeat: VehicleSeat = null;
	public vehicleEntryInstance: VehicleEntryInstance = null;
	
	private physicsEnabled: boolean = true;

	constructor(gltf: any)
	{
		super();

		this.readCharacterData(gltf);
		this.setAnimations(gltf.animations);

		// The visuals group is centered for easy character tilting
		this.tiltContainer = new THREE.Group();
		this.add(this.tiltContainer);

		// Model container is used to reliably ground the character, as animation can alter the position of the model itself
		this.modelContainer = new THREE.Group();
		this.modelContainer.position.y = -0.57;
		this.tiltContainer.add(this.modelContainer);
		this.modelContainer.add(gltf.scene);

		this.mixer = new THREE.AnimationMixer(gltf.scene);

		this.velocitySimulator = new VectorSpringSimulator(60, this.defaultVelocitySimulatorMass, this.defaultVelocitySimulatorDamping);
		this.rotationSimulator = new RelativeSpringSimulator(60, this.defaultRotationSimulatorMass, this.defaultRotationSimulatorDamping);

		this.viewVector = new THREE.Vector3();

		// Actions
		this.actions = {
			'up': new KeyBinding('KeyW'),
			'down': new KeyBinding('KeyS'),
			'left': new KeyBinding('KeyA'),
			'right': new KeyBinding('KeyD'),
			'run': new KeyBinding('ShiftLeft'),
			'jump': new KeyBinding('Space'),
			'use': new KeyBinding('KeyE'),
			'enter': new KeyBinding('KeyF'),
			'enter_passenger': new KeyBinding('KeyG'),
			'seat_switch': new KeyBinding('KeyX'),
			'primary': new KeyBinding('Mouse0'),
			'secondary': new KeyBinding('Mouse1'),
		};

		// Physics
		// Player Capsule
		this.characterCapsule = new CapsuleCollider({
			mass: 1,
			position: new CANNON.Vec3(),
			height: 0.5,
			radius: 0.25,
			segments: 8,
			friction: 0.0
		});
		// capsulePhysics.physical.collisionFilterMask = ~CollisionGroups.Trimesh;
		this.characterCapsule.body.shapes.forEach((shape) => {
			// tslint:disable-next-line: no-bitwise
			shape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
		});
		this.characterCapsule.body.allowSleep = false;

		// Move character to different collision group for raycasting
		this.characterCapsule.body.collisionFilterGroup = 2;

		// Disable character rotation
		this.characterCapsule.body.fixedRotation = true;
		this.characterCapsule.body.updateMassProperties();

		// Ray cast debug
		const boxGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
		const boxMat = new THREE.MeshLambertMaterial({
			color: 0xff0000
		});
		this.raycastBox = new THREE.Mesh(boxGeo, boxMat);
		this.raycastBox.visible = false; // debug only: World.params.Debug_Physics

		// Soft blob that rides the surface under the feet (asphalt, grass, floors)
		this.contactShadow = new ContactShadow();

		// Physics pre/post step callback bindings
		this.characterCapsule.body.preStep = (body: CANNON.Body) => { this.physicsPreStep(body, this); };
		this.characterCapsule.body.postStep = (body: CANNON.Body) => { this.physicsPostStep(body, this); };

		// States
		this.setState(new Idle(this));
	}

	public setAnimations(animations: []): void
	{
		this.animations = animations;
	}

	public setArcadeVelocityInfluence(x: number, y: number = x, z: number = x): void
	{
		this.arcadeVelocityInfluence.set(x, y, z);
	}

	public setViewVector(vector: THREE.Vector3): void
	{
		this.viewVector.copy(vector).normalize();
	}

	/**
	 * Set state to the player. Pass state class (function) name.
	 * @param {function} State 
	 */
	public setState(state: ICharacterState): void
	{
		this.charState = state;
		this.charState.onInputChange();
	}

	public setPosition(x: number, y: number, z: number): void
	{
		if (this.physicsEnabled)
		{
			this.characterCapsule.body.previousPosition.set(x, y, z);
			this.characterCapsule.body.position.set(x, y, z);
			this.characterCapsule.body.interpolatedPosition.set(x, y, z);
		}
		else
		{
			this.position.set(x, y, z);
		}
	}

	public resetVelocity(): void
	{
		this.velocity.x = 0;
		this.velocity.y = 0;
		this.velocity.z = 0;

		this.characterCapsule.body.velocity.x = 0;
		this.characterCapsule.body.velocity.y = 0;
		this.characterCapsule.body.velocity.z = 0;

		this.velocitySimulator.init();
	}

	public setArcadeVelocityTarget(velZ: number, velX: number = 0, velY: number = 0): void
	{
		this.velocityTarget.z = velZ;
		this.velocityTarget.x = velX;
		this.velocityTarget.y = velY;
	}

	public setOrientation(vector: THREE.Vector3, instantly: boolean = false): void
	{
		_charLookVec.copy(vector).setY(0);
		if (_charLookVec.lengthSq() > 1e-8) {
			_charLookVec.normalize();
		} else {
			return;
		}
		this.orientationTarget.copy(_charLookVec);
		
		if (instantly)
		{
			this.orientation.copy(_charLookVec);
		}
	}

	public resetOrientation(): void
	{
		const forward = Utils.getForward(this);
		this.setOrientation(forward, true);
	}

	public setBehaviour(behaviour: ICharacterAI): void
	{
		behaviour.character = this;
		this.behaviour = behaviour;
	}

	public setPhysicsEnabled(value: boolean): void {
		if (this.physicsEnabled === value) return;
		this.physicsEnabled = value;

		if (value === true)
		{
			this.world.physicsWorld.addBody(this.characterCapsule.body);
		}
		else
		{
			this.world.physicsWorld.remove(this.characterCapsule.body);
		}
	}

	public readCharacterData(gltf: any): void
	{
		gltf.scene.traverse((child) => {

			if (child.isMesh)
			{
				Utils.setupMeshProperties(child);

				if (child.isSkinnedMesh)
				{
					child.frustumCulled = false;
				}

				if (child.material !== undefined)
				{
					this.materials.push(child.material);
				}
			}
		});
	}

	public handleKeyboardEvent(event: KeyboardEvent, code: string, pressed: boolean): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.handleKeyboardEvent(event, code, pressed);
		}
		else
		{
			// Free camera
			if (code === 'KeyC' && pressed === true && event.shiftKey === true)
			{
				this.resetControls();
				this.world.cameraOperator.characterCaller = this;
				this.world.inputManager.setInputReceiver(this.world.cameraOperator);
			}
			else if (code === 'KeyR' && pressed === true && event.shiftKey === true)
			{
				this.world.restartScenario();
			}
			else
			{
				for (const action in this.actions) {
					if (this.actions.hasOwnProperty(action)) {
						const binding = this.actions[action];
	
						if (_.includes(binding.eventCodes, code))
						{
							this.triggerAction(action, pressed);
						}
					}
				}
			}
		}
	}

	public handleMouseButton(event: MouseEvent, code: string, pressed: boolean): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.handleMouseButton(event, code, pressed);
		}
		else
		{
			for (const action in this.actions) {
				if (this.actions.hasOwnProperty(action)) {
					const binding = this.actions[action];

					if (_.includes(binding.eventCodes, code))
					{
						this.triggerAction(action, pressed);
					}
				}
			}
		}
	}

	public handleMouseMove(event: MouseEvent, deltaX: number, deltaY: number): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.handleMouseMove(event, deltaX, deltaY);
		}
		else
		{
			this.world.cameraOperator.move(deltaX, deltaY);
		}
	}
	
	public handleMouseWheel(event: WheelEvent, value: number): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.handleMouseWheel(event, value);
		}
		else
		{
			this.world.scrollTheTimeScale(value);
		}
	}

	public triggerAction(actionName: string, value: boolean): void
	{
		// Get action and set it's parameters
		let action = this.actions[actionName];

		if (action.isPressed !== value)
		{
			// Set value
			action.isPressed = value;

			// Reset the 'just' attributes
			action.justPressed = false;
			action.justReleased = false;

			// Set the 'just' attributes
			if (value) action.justPressed = true;
			else action.justReleased = true;

			// Tell player to handle states according to new input
			this.charState.onInputChange();

			// Reset the 'just' attributes
			action.justPressed = false;
			action.justReleased = false;
		}
	}

	public takeControl(): void
	{
		if (this.world !== undefined)
		{
			this.world.inputManager.setInputReceiver(this);
		}
		else
		{
			console.warn('Attempting to take control of a character that doesn\'t belong to a world.');
		}
	}

	public clearInputFlags(): void
	{
		for (const action in this.actions) {
			if (this.actions.hasOwnProperty(action)) {
				const binding = this.actions[action];
				binding.isPressed = false;
				binding.justPressed = false;
				binding.justReleased = false;
			}
		}
	}

	public resetControls(): void
	{
		for (const action in this.actions) {
			if (this.actions.hasOwnProperty(action)) {
				this.triggerAction(action, false);
			}
		}
	}

	public update(timeStep: number): void
	{
		this.behaviour?.update(timeStep);
		this.vehicleEntryInstance?.update(timeStep);
		// console.log(this.occupyingSeat);
		this.charState?.update(timeStep);

		// this.visuals.position.copy(this.modelOffset);
		if (this.physicsEnabled) this.springMovement(timeStep);
		if (this.physicsEnabled) this.springRotation(timeStep);
		if (this.physicsEnabled) this.rotateModel();
		if (this.mixer !== undefined) this.mixer.update(timeStep);

		// Sync physics/graphics
		if (this.physicsEnabled)
		{
			this.position.set(
				this.characterCapsule.body.interpolatedPosition.x,
				this.characterCapsule.body.interpolatedPosition.y,
				this.characterCapsule.body.interpolatedPosition.z
			);
		}
		else {
			this.getWorldPosition(_charNewPos);

			this.characterCapsule.body.position.set(_charNewPos.x, _charNewPos.y, _charNewPos.z);
			this.characterCapsule.body.interpolatedPosition.set(_charNewPos.x, _charNewPos.y, _charNewPos.z);
		}

		this.updateMatrixWorld();

		const feetY = this.physicsEnabled
			? this.characterCapsule.body.interpolatedPosition.y - this.rayCastLength
			: this.position.y;
		this.isInWater = this.world
			? this.world.isInWater(this.position.x, feetY, this.position.z)
			: false;

		if (this.contactShadow) {
			if (!this.physicsEnabled || this.occupyingSeat !== null) {
				this.contactShadow.mesh.visible = false;
			} else {
				this.contactShadow.update(this.world, this.position.x, feetY, this.position.z);
			}
		}
	}

	public inputReceiverInit(): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.inputReceiverInit();
			return;
		}

		this.world.cameraOperator.setRadius(1.6, true);
		this.world.cameraOperator.followMode = false;
		// this.world.dirLight.target = this;

		this.displayControls();
	}

	public displayControls(): void
	{
		this.world.updateControls([
			{
				keys: ['W', 'A', 'S', 'D'],
				desc: 'Movement'
			},
			{
				keys: ['Shift'],
				desc: 'Sprint'
			},
			{
				keys: ['Space'],
				desc: 'Jump'
			},
			{
				keys: ['F', 'or', 'G'],
				desc: 'Enter vehicle'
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

	public inputReceiverUpdate(timeStep: number): void
	{
		if (this.controlledObject !== undefined)
		{
			this.controlledObject.inputReceiverUpdate(timeStep);
		}
		else
		{
			// Look in camera's direction
			this.viewVector.subVectors(this.position, this.world.camera.position);
			this.getWorldPosition(this.world.cameraOperator.target);
		}
		
	}

	public setAnimation(clipName: string, fadeIn: number): number
	{
		if (this.mixer !== undefined)
		{
			// gltf
			let clip = THREE.AnimationClip.findByName( this.animations, clipName );

			let action = this.mixer.clipAction(clip);
			if (action === null)
			{
				console.error(`Animation ${clipName} not found!`);
				return 0;
			}

			this.mixer.stopAllAction();
			action.fadeIn(fadeIn);
			action.play();

			return action.getClip().duration;
		}
	}

	public springMovement(timeStep: number): void
	{
		// Simulator
		this.velocitySimulator.target.copy(this.velocityTarget);
		this.velocitySimulator.simulate(timeStep);

		// Update values
		this.velocity.copy(this.velocitySimulator.position);
		this.acceleration.copy(this.velocitySimulator.velocity);
	}

	public springRotation(timeStep: number): void
	{
		// Spring rotation
		// Figure out angle between current and target orientation
		let angle = Utils.getSignedAngleBetweenVectors(this.orientation, this.orientationTarget);

		// Simulator
		this.rotationSimulator.target = angle;
		this.rotationSimulator.simulate(timeStep);
		let rot = this.rotationSimulator.position;

		// Updating values
		this.orientation.applyAxisAngle(_charUp, rot);
		this.angularVelocity = this.rotationSimulator.velocity;
	}

	public getLocalMovementDirection(): THREE.Vector3
	{
		const positiveX = this.actions.right.isPressed ? -1 : 0;
		const negativeX = this.actions.left.isPressed ? 1 : 0;
		const positiveZ = this.actions.up.isPressed ? 1 : 0;
		const negativeZ = this.actions.down.isPressed ? -1 : 0;

		return _charLocalDir.set(positiveX + negativeX, 0, positiveZ + negativeZ).normalize();
	}

	public getCameraRelativeMovementVector(): THREE.Vector3
	{
		const localDirection = this.getLocalMovementDirection();
		_charFlatView.set(this.viewVector.x, 0, this.viewVector.z).normalize();

		return Utils.appplyVectorMatrixXZ(_charFlatView, localDirection);
	}

	public setCameraRelativeOrientationTarget(): void
	{
		if (this.vehicleEntryInstance === null)
		{
			let moveVector = this.getCameraRelativeMovementVector();
	
			if (moveVector.x === 0 && moveVector.y === 0 && moveVector.z === 0)
			{
				this.setOrientation(this.orientation);
			}
			else
			{
				this.setOrientation(moveVector);
			}
		}
	}

	public rotateModel(): void
	{
		this.lookAt(this.position.x + this.orientation.x, this.position.y + this.orientation.y, this.position.z + this.orientation.z);
		this.tiltContainer.rotation.z = (-this.angularVelocity * 2.3 * this.velocity.length());
		this.tiltContainer.position.setY((Math.cos(Math.abs(this.angularVelocity * 2.3 * this.velocity.length())) / 2) - 0.5);
	}

	public jump(initJumpSpeed: number = -1): void
	{
		this.wantsToJump = true;
		this.initJumpSpeed = initJumpSpeed;
	}

	public findVehicleToEnter(wantsToDrive: boolean): void
	{
		// Find closest vehicle within exact 4.5-unit boarding distance (matches mobile ركوب button)
		let vehicleFinder = new ClosestObjectFinder<Vehicle>(this.position, 4.5);
		this.world.vehicles.forEach((vehicle) =>
		{
			vehicleFinder.consider(vehicle, vehicle.position);
		});

		if (vehicleFinder.closestObject !== undefined)
		{
			let vehicle = vehicleFinder.closestObject;

			// Prefer driver seat first when boarding to drive
			let targetSeat: VehicleSeat | undefined;
			if (wantsToDrive)
			{
				targetSeat = vehicle.seats.find((s) => s.type === SeatType.Driver && s.occupiedBy === null);
			}
			if (!targetSeat)
			{
				let seatFinder = new ClosestObjectFinder<VehicleSeat>(this.position);
				for (const seat of vehicle.seats)
				{
					if (seat.occupiedBy !== null) continue;
					if (wantsToDrive && seat.type === SeatType.Driver)
					{
						seat.seatPointObject.getWorldPosition(_charWorldPos);
						seatFinder.consider(seat, _charWorldPos);
					}
					else if (!wantsToDrive && seat.type === SeatType.Passenger)
					{
						seat.seatPointObject.getWorldPosition(_charWorldPos);
						seatFinder.consider(seat, _charWorldPos);
					}
				}
				targetSeat = seatFinder.closestObject ?? vehicle.seats[0];
			}

			if (targetSeat !== undefined)
			{
				// Pick closest entry point on the chosen seat and play the full open-door + sit-down animation
				let entryPoint: THREE.Object3D | undefined;
				if (targetSeat.entryPoints && targetSeat.entryPoints.length > 0)
				{
					let entryPointFinder = new ClosestObjectFinder<Object3D>(this.position);
					for (const point of targetSeat.entryPoints)
					{
						if (!point) continue;
						point.getWorldPosition(_charWorldPos);
						entryPointFinder.consider(point, _charWorldPos);
					}
					entryPoint = entryPointFinder.closestObject;
				}

				if (entryPoint !== undefined)
				{
					// Already walking toward this exact seat? Keep walking without resetting path
					if (
						this.vehicleEntryInstance !== null &&
						this.vehicleEntryInstance.targetSeat === targetSeat &&
						this.vehicleEntryInstance.entryPoint === entryPoint
					)
					{
						return;
					}

					const vehicleObj = vehicle as unknown as THREE.Object3D;
					vehicleObj.updateMatrixWorld(true);
					entryPoint.getWorldPosition(_charWorldPos);
					_charLocalEntry.copy(_charWorldPos);
					vehicleObj.worldToLocal(_charLocalEntry);
					_charLocalPos.copy(this.position);
					vehicleObj.worldToLocal(_charLocalPos);

					const doorSideSign = _charLocalEntry.x >= 0 ? 1 : -1;
					const charSameSide = _charLocalPos.x * doorSideSign >= 0.25;
					const horizDist = Math.hypot(_charWorldPos.x - this.position.x, _charWorldPos.z - this.position.z);
					const heightDiff = Math.abs(_charWorldPos.y - this.position.y);

					if (charSameSide && horizDist <= 1.55 && heightDiff < 2.2)
					{
						this.enterVehicle(targetSeat, entryPoint);
					}
					else
					{
						this.clearInputFlags();
						this.vehicleEntryInstance = new VehicleEntryInstance(this, targetSeat, entryPoint, wantsToDrive);
						this.setState(new Walk(this));
					}
				}
				else
				{
					this.teleportToVehicle(vehicle, targetSeat);
				}
			}
		}
	}

	public enterVehicle(seat: VehicleSeat, entryPoint: THREE.Object3D): void
	{
		if (!seat || !entryPoint) return;
		this.vehicleEntryInstance = null;
		this.clearInputFlags();
		this.resetVelocity();
		if (this.contactShadow) this.contactShadow.mesh.visible = false;

		if (seat.door !== undefined && seat.door.rotation < 0.5)
		{
			this.setState(new OpenVehicleDoor(this, seat, entryPoint));
		}
		else
		{
			this.setState(new EnteringVehicle(this, seat, entryPoint));
		}
	}

	public teleportToVehicle(vehicle: Vehicle, seat: VehicleSeat): void
	{
		this.vehicleEntryInstance = null;
		this.clearInputFlags();
		this.resetVelocity();
		this.rotateModel();
		this.setPhysicsEnabled(false);
		this.tiltContainer.rotation.z = 0;
		if (this.contactShadow) this.contactShadow.mesh.visible = false;

		(vehicle as unknown as THREE.Object3D).updateMatrixWorld(true);
		this.updateMatrixWorld(true);
		(vehicle as unknown as THREE.Object3D).attach(this);

		// Transform seat world position into vehicle local space (handles nested seat nodes cleanly)
		seat.seatPointObject.getWorldPosition(_charWorldPos);
		(vehicle as unknown as THREE.Object3D).worldToLocal(_charWorldPos);
		this.position.set(_charWorldPos.x, _charWorldPos.y + 0.6, _charWorldPos.z);
		this.quaternion.copy(seat.seatPointObject.quaternion);

		this.occupySeat(seat);
		this.setState(new Driving(this, seat));
		this.startControllingVehicle(vehicle, seat);
	}

	public startControllingVehicle(vehicle: IControllable, seat: VehicleSeat): void
	{
		if (this.controlledObject !== vehicle)
		{
			this.transferControls(vehicle);
			this.clearInputFlags();
	
			this.controlledObject = vehicle;
			this.controlledObject.allowSleep(false);
			vehicle.inputReceiverInit();
	
			vehicle.controllingCharacter = this;
		}
	}

	public transferControls(entity: IControllable): void
	{
		for (const action1 in this.actions) {
			if (action1 === 'enter' || action1 === 'enter_passenger') continue;
			if (this.actions.hasOwnProperty(action1)) {
				for (const action2 in entity.actions) {
					if (action2 === 'exitVehicle') continue;
					if (entity.actions.hasOwnProperty(action2)) {

						let a1 = this.actions[action1];
						let a2 = entity.actions[action2];

						a1.eventCodes.forEach((code1) => {
							a2.eventCodes.forEach((code2) => {
								if (code1 === code2)
								{
									entity.triggerAction(action2, a1.isPressed);
								}
							});
						});
					}
				}
			}
		}
	}

	public stopControllingVehicle(): void
	{
		if (this.controlledObject?.controllingCharacter === this)
		{
			this.controlledObject.allowSleep(true);
			this.controlledObject.controllingCharacter = undefined;
			this.controlledObject.resetControls();
			this.controlledObject = undefined;
			this.inputReceiverInit();
		}
	}

	public exitVehicle(): void
	{
		if (this.occupyingSeat !== null)
		{
			const seat = this.occupyingSeat;
			const vehicle = seat.vehicle as unknown as Vehicle;

			this.vehicleEntryInstance = null;
			this.clearInputFlags();
			this.resetVelocity();
			this.modelContainer.visible = true;
			this.tiltContainer.rotation.z = 0;
			this.tiltContainer.position.y = 0;
			if (this.contactShadow) this.contactShadow.mesh.visible = false;

			// Hand control back from vehicle so throttle/steering stop and mobile pedals hide immediately
			this.stopControllingVehicle();

			if (vehicle.entityType === EntityType.Airplane)
			{
				this.setState(new ExitingAirplane(this, seat));
			}
			else if (seat.entryPoints && seat.entryPoints[0])
			{
				this.setState(new ExitingVehicle(this, seat));
			}
			else
			{
				// Fallback when a custom vehicle has no entryPoint node authored
				_charExitPos.set(-1.85, 0, 0.2).applyQuaternion(vehicle.quaternion).add(vehicle.position);
				const surfaceY = this.world && typeof this.world.getTerrainHeightAt === 'function'
					? this.world.getTerrainHeightAt(_charExitPos.x, _charExitPos.z)
					: _charExitPos.y;
				const waterY = this.world && typeof this.world.waterLevel === 'number'
					? this.world.waterLevel
					: 0;
				const exitY = Math.max(surfaceY, waterY) + this.rayCastLength + 0.06;

				this.world.graphicsWorld.attach(this);
				this.setPhysicsEnabled(true);
				this.setPosition(_charExitPos.x, exitY, _charExitPos.z);
				this.position.set(_charExitPos.x, exitY, _charExitPos.z);
				this.characterCapsule.body.velocity.set(0, 0, 0);
				this.resetOrientation();
				this.leaveSeat();
				this.feetRaycast();
				this.setState(new Idle(this));
			}
		}
	}

	public occupySeat(seat: VehicleSeat): void
	{
		this.occupyingSeat = seat;
		seat.occupiedBy = this;
	}

	public leaveSeat(): void
	{
		if (this.occupyingSeat !== null)
		{
			this.occupyingSeat.occupiedBy = null;
			this.occupyingSeat = null;
		}
	}

	public physicsPreStep(body: CANNON.Body, character: Character): void
	{
		character.feetRaycast();
		character.stepProbe();

		// Raycast debug
		if (character.rayHasHit)
		{
			if (character.raycastBox.visible) {
				character.raycastBox.position.x = character.rayResult.hitPointWorld.x;
				character.raycastBox.position.y = character.rayResult.hitPointWorld.y;
				character.raycastBox.position.z = character.rayResult.hitPointWorld.z;
			}
		}
		else
		{
			if (character.raycastBox.visible) {
				character.raycastBox.position.set(body.position.x, body.position.y - character.rayCastLength - character.raySafeOffset, body.position.z);
			}
		}
	}

	public feetRaycast(): void
	{
		// Player ray casting (zero per-step allocation)
		let body = this.characterCapsule.body;
		const slopeExtra = body.velocity.y <= 0.35 ? this.groundSnapMargin : 0;
		let rayEndY = body.position.y - this.rayCastLength - this.raySafeOffset - slopeExtra;
		if (
			body.velocity.y <= 0.35 &&
			this.world &&
			typeof this.world.getRoadSurfaceHeightAt === 'function'
		) {
			const roadY = this.world.getRoadSurfaceHeightAt(body.position.x, body.position.z);
			if (roadY > -Infinity && body.position.y - this.rayCastLength <= roadY + this.raySafeOffset + slopeExtra) {
				rayEndY = Math.min(rayEndY, roadY - 8.0);
			}
		}
		_charRayStart.set(body.position.x, body.position.y, body.position.z);
		_charRayEnd.set(body.position.x, rayEndY, body.position.z);
		// Cast the ray
		this.rayHasHit = this.world.physicsWorld.raycastClosest(_charRayStart, _charRayEnd, _charRayOptions, this.rayResult);
	}

	/**
	* Short forward/downward probe from the feet: finds a ledge up to stepHeight above the
	* current ground (sidewalk curb 0.18 m, porch steps 0.19-0.21 m). Walls taller than
	* stepHeight are ignored, so the capsule still blocks them.
	*/
	public stepProbe(): void
	{
		this.stepTargetY = -Infinity;
		this.stepIsStair = false;
		if (!this.rayHasHit) return;

		const body = this.characterCapsule.body;

		// Probe along the *intended* walking direction: pressing into a curb collapses the
		// body velocity, so the input vector is what keeps the step alive while blocked.
		const orient = this.orientation;
		let dirX = orient.x * this.velocity.z + orient.z * this.velocity.x;
		let dirZ = orient.z * this.velocity.z - orient.x * this.velocity.x;
		let len = Math.sqrt(dirX * dirX + dirZ * dirZ);
		if (len * this.moveSpeed < 0.2) {
			dirX = body.velocity.x;
			dirZ = body.velocity.z;
			len = Math.sqrt(dirX * dirX + dirZ * dirZ);
		}
		if (len < 1e-4) return; // standing still: nothing to climb

		const feetY = body.position.y - this.rayCastLength;
		const ahead = this.stepProbeDistance;
		_stepRayStart.set(
			body.position.x + (dirX / len) * ahead,
			feetY + this.stepHeight + 0.12,
			body.position.z + (dirZ / len) * ahead
		);
		_stepRayEnd.set(_stepRayStart.x, feetY - 0.18, _stepRayStart.z);

		if (!this.world.physicsWorld.raycastClosest(_stepRayStart, _stepRayEnd, _charRayOptions, this.stepRayResult)) return;

		const rise = this.stepRayResult.hitPointWorld.y - this.rayResult.hitPointWorld.y;
		if (rise > 0.02 && rise <= this.stepHeight) {
			this.stepTargetY = this.stepRayResult.hitPointWorld.y;
			this.stepIsStair = (this.stepRayResult.body as any)?.isStair === true;
		}
	}

	public physicsPostStep(body: CANNON.Body, character: Character): void
	{
		// Get velocities (zero per-step allocation)
		_charSimVel.set(body.velocity.x, body.velocity.y, body.velocity.z);

		// Take local velocity
		_charArcadeVel.copy(character.velocity).multiplyScalar(character.moveSpeed);
		// Turn local into global (inlined appplyVectorMatrixXZ)
		const orient = character.orientation;
		const ax = orient.x * _charArcadeVel.z + orient.z * _charArcadeVel.x;
		const az = orient.z * _charArcadeVel.z - orient.x * _charArcadeVel.x;
		_charArcadeVel.x = ax;
		_charArcadeVel.z = az;

		// Additive velocity mode
		if (character.arcadeVelocityIsAdditive)
		{
			_charNewVel.copy(_charSimVel);

			_charGlobalTarget.set(
				orient.x * character.velocityTarget.z + orient.z * character.velocityTarget.x,
				character.velocityTarget.y,
				orient.z * character.velocityTarget.z - orient.x * character.velocityTarget.x
			);
			_charAddVel.copy(_charArcadeVel).multiply(character.arcadeVelocityInfluence);

			if (Math.abs(_charSimVel.x) < Math.abs(_charGlobalTarget.x * character.moveSpeed) || Utils.haveDifferentSigns(_charSimVel.x, _charArcadeVel.x)) { _charNewVel.x += _charAddVel.x; }
			if (Math.abs(_charSimVel.y) < Math.abs(_charGlobalTarget.y * character.moveSpeed) || Utils.haveDifferentSigns(_charSimVel.y, _charArcadeVel.y)) { _charNewVel.y += _charAddVel.y; }
			if (Math.abs(_charSimVel.z) < Math.abs(_charGlobalTarget.z * character.moveSpeed) || Utils.haveDifferentSigns(_charSimVel.z, _charArcadeVel.z)) { _charNewVel.z += _charAddVel.z; }
		}
		else
		{
			_charNewVel.set(
				THREE.MathUtils.lerp(_charSimVel.x, _charArcadeVel.x, character.arcadeVelocityInfluence.x),
				THREE.MathUtils.lerp(_charSimVel.y, _charArcadeVel.y, character.arcadeVelocityInfluence.y),
				THREE.MathUtils.lerp(_charSimVel.z, _charArcadeVel.z, character.arcadeVelocityInfluence.z),
			);
		}

		// If we're hitting the ground, stick to ground
		if (character.rayHasHit)
		{
			// Flatten velocity
			_charNewVel.y = 0;

			// Move on top of moving objects
			if (character.rayResult.body.mass > 0)
			{
				character.rayResult.body.getVelocityAtWorldPoint(character.rayResult.hitPointWorld, _charPointVel);
				_charNewVel.x += _charPointVel.x;
				_charNewVel.y += _charPointVel.y;
				_charNewVel.z += _charPointVel.z;
			}

			// Measure the normal vector offset from direct "up" vector and transform it into a matrix
			_charNormal.set(
				character.rayResult.hitNormalWorld.x,
				character.rayResult.hitNormalWorld.y,
				character.rayResult.hitNormalWorld.z
			);
			const cosSlope = THREE.MathUtils.clamp(_charNormal.y, -1, 1);
			const slopeAngle = Math.acos(cosSlope);
			if (slopeAngle <= character.maxSlopeAngle)
			{
				_charSlopeQuat.setFromUnitVectors(_charUp, _charNormal);
				_charSlopeMat.makeRotationFromQuaternion(_charSlopeQuat);

				// Rotate the velocity vector smoothly along walkable slopes (<= 55.8 deg)
				_charNewVel.applyMatrix4(_charSlopeMat);
			}
			else
			{
				// On sheer cliffs (> 55.8 deg), prevent climbing straight up while keeping lateral slide
				const pushIntoCliff = _charNewVel.x * _charNormal.x + _charNewVel.z * _charNormal.z;
				if (pushIntoCliff < 0) {
					const hLenSq = _charNormal.x * _charNormal.x + _charNormal.z * _charNormal.z;
					if (hLenSq > 1e-6) {
						const k = pushIntoCliff / hLenSq;
						_charNewVel.x -= _charNormal.x * k;
						_charNewVel.z -= _charNormal.z * k;
					}
				}
			}

			// Apply velocity
			body.velocity.x = _charNewVel.x;
			body.velocity.y = _charNewVel.y;
			body.velocity.z = _charNewVel.z;

			// Ground character on the exact visual surface (including raised asphalt roads between 128x128 Heightfield vertices).
			let groundY = character.rayResult.hitPointWorld.y;
			if (
				character.world &&
				typeof character.world.getRoadSurfaceHeightAt === 'function' &&
				character.rayResult.body &&
				character.rayResult.body.mass === 0 &&
				!(character.rayResult.body as any).isStair
			) {
				const roadY = character.world.getRoadSurfaceHeightAt(body.position.x, body.position.z);
				if (roadY > groundY && roadY - groundY <= 8.0) {
					groundY = roadY;
				}
			}
			const stepRise = character.stepTargetY > groundY
				? Math.min(character.stepTargetY - groundY, character.stepHeight)
				: 0;
			character.onStairs = (character.rayResult.body as any)?.isStair === true || character.stepIsStair;
			// Stairs rise a touch faster (the capsule must never sink into the next tread) and
			// descend softer, so a whole flight reads as one smooth slope instead of steps.
			const climb = stepRise > character.stepOffsetY
				? character.stepIsStair ? 0.5 : 0.45
				: character.stepIsStair ? 0.65 : 0.9;
			character.stepOffsetY += (stepRise - character.stepOffsetY) * climb;
			if (character.stepOffsetY < 0.001) character.stepOffsetY = 0;
			body.position.y = groundY + character.rayCastLength + character.stepOffsetY + (_charNewVel.y / character.world.physicsFrameRate);
		}
		else
		{
			// If we're in air
			body.velocity.x = _charNewVel.x;
			body.velocity.y = _charNewVel.y;
			body.velocity.z = _charNewVel.z;

			// Save last in-air information
			character.groundImpactData.velocity.x = body.velocity.x;
			character.groundImpactData.velocity.y = body.velocity.y;
			character.groundImpactData.velocity.z = body.velocity.z;
		}

		// Jumping
		if (character.wantsToJump)
		{
			// If initJumpSpeed is set
			if (character.initJumpSpeed > -1)
			{
				// Flatten velocity
				body.velocity.y = 0;
				let speed = Math.max(character.velocitySimulator.position.length() * 4, character.initJumpSpeed);
				body.velocity.set(
					character.orientation.x * speed,
					character.orientation.y * speed,
					character.orientation.z * speed
				);
			}
			else {
				// Moving objects compensation
				character.rayResult.body.getVelocityAtWorldPoint(character.rayResult.hitPointWorld, _charJumpAdd);
				body.velocity.vsub(_charJumpAdd, body.velocity);
			}

			// Add positive vertical velocity 
			body.velocity.y += 4;
			// Move above ground by 2x safe offset value
			body.position.y += character.raySafeOffset * 2;
			// Reset flag
			character.wantsToJump = false;
		}
	}

	public addToWorld(world: World): void
	{
		if (_.includes(world.characters, this))
		{
			console.warn('Adding character to a world in which it already exists.');
		}
		else
		{
			// Set world
			this.world = world;

			// Register character
			world.characters.push(this);

			// Register physics
			world.physicsWorld.addBody(this.characterCapsule.body);

			// Add to graphicsWorld
			world.graphicsWorld.add(this);
			world.graphicsWorld.add(this.raycastBox);
			world.graphicsWorld.add(this.contactShadow.mesh);

			// Shadow cascades (guard against duplicate setup on cached materials)
			this.materials.forEach((mat) =>
			{
				if (!mat.defines || !mat.defines.USE_CSM)
				{
					world.sky.csm.setupMaterial(mat);
				}
			});
		}
	}

	public removeFromWorld(world: World): void
	{
		if (!_.includes(world.characters, this))
		{
			console.warn('Removing character from a world in which it isn\'t present.');
		}
		else
		{
			if (world.inputManager.inputReceiver === this)
			{
				world.inputManager.inputReceiver = undefined;
			}

			this.world = undefined;

			// Remove from characters
			_.pull(world.characters, this);

			// Remove physics
			world.physicsWorld.remove(this.characterCapsule.body);

			// Remove visuals & dispose per-character debug box
			world.graphicsWorld.remove(this);
			world.graphicsWorld.remove(this.raycastBox);
			world.graphicsWorld.remove(this.contactShadow.mesh);
			if (this.raycastBox.geometry) this.raycastBox.geometry.dispose();
			if (this.raycastBox.material && !Array.isArray(this.raycastBox.material)) this.raycastBox.material.dispose();
		}
	}
}