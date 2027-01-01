import * as THREE from 'three';
import
{
	CharacterStateBase,
} from '../_stateLibrary';
import { Character } from '../../Character';
import { IControllable } from '../../../interfaces/IControllable';
import { Driving } from './Driving';
import { VehicleSeat } from '../../../vehicles/VehicleSeat';
import { Side } from '../../../enums/Side';
import { Sitting } from './Sitting';
import { SeatType } from '../../../enums/SeatType';
import { EntityType } from '../../../enums/EntityType';
import { Object3D } from 'three';
import * as Utils from '../../../core/FunctionLibrary';
import { SpringSimulator } from '../../../physics/spring_simulation/SpringSimulator';

const _evZero = new THREE.Vector3(0, 0, 0);
const _evOffset = new THREE.Vector3();
const _evStartAdj = new THREE.Vector3();
const _evLerpPos = new THREE.Vector3();
const _evWorldPos = new THREE.Vector3();
const _evWorldQuat = new THREE.Quaternion();
const _evVehicleQuatInv = new THREE.Quaternion();

export class EnteringVehicle extends CharacterStateBase
{
	private vehicle: IControllable;
	private animData: any;
	private seat: VehicleSeat;

	private initialPositionOffset: THREE.Vector3 = new THREE.Vector3();
	private startPosition: THREE.Vector3 = new THREE.Vector3();
	private endPosition: THREE.Vector3 = new THREE.Vector3();
	private startRotation: THREE.Quaternion = new THREE.Quaternion();
	private endRotation: THREE.Quaternion = new THREE.Quaternion();

	private factorSimulator: SpringSimulator;

	constructor(character: Character, seat: VehicleSeat, entryPoint: Object3D)
	{
		super(character);

		this.canFindVehiclesToEnter = false;
		this.vehicle = seat.vehicle;
		this.seat = seat;

		const side = Utils.detectRelativeSide(entryPoint, seat.seatPointObject);
		this.animData = this.getEntryAnimations(seat.vehicle.entityType);
		this.playAnimation(this.animData[side] ?? this.animData[Side.Left], 0.1);
		if (!this.animationLength || this.animationLength <= 0)
		{
			this.animationLength = 0.58;
		}

		const vehicleObj = this.seat.vehicle as unknown as THREE.Object3D;
		this.character.resetVelocity();
		this.character.tiltContainer.rotation.z = 0;
		this.character.tiltContainer.position.y = 0;
		this.character.setPhysicsEnabled(false);

		vehicleObj.updateMatrixWorld(true);
		this.character.updateMatrixWorld(true);
		vehicleObj.attach(this.character);

		entryPoint.getWorldPosition(_evWorldPos);
		vehicleObj.worldToLocal(_evWorldPos);
		this.startPosition.copy(_evWorldPos);
		this.startPosition.y += 0.53;

		seat.seatPointObject.getWorldPosition(_evWorldPos);
		vehicleObj.worldToLocal(_evWorldPos);
		this.endPosition.copy(_evWorldPos);
		this.endPosition.y += 0.6;
		this.initialPositionOffset.copy(this.startPosition).sub(this.character.position);

		this.startRotation.copy(this.character.quaternion);
		vehicleObj.getWorldQuaternion(_evVehicleQuatInv).inverse();
		seat.seatPointObject.getWorldQuaternion(_evWorldQuat);
		this.endRotation.copy(_evVehicleQuatInv).multiply(_evWorldQuat);

		this.factorSimulator = new SpringSimulator(60, 10, 0.5);
		this.factorSimulator.target = 1;
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		if (this.animationEnded(timeStep))
		{
			this.character.occupySeat(this.seat);
			this.character.setPosition(this.endPosition.x, this.endPosition.y, this.endPosition.z);
			this.character.quaternion.copy(this.endRotation);

			if (this.seat.type === SeatType.Driver)
			{
				if (this.seat.door) this.seat.door.physicsEnabled = true;
				this.character.setState(new Driving(this.character, this.seat));
			}
			else if (this.seat.type === SeatType.Passenger)
			{
				this.character.setState(new Sitting(this.character, this.seat));
			}
		}
		else
		{
			if (this.seat.door)
			{
				this.seat.door.physicsEnabled = false;
				this.seat.door.rotation = 1;
			}

			const duration = Math.max(0.05, this.animationLength - (this.animData.end_early ?? 0));
			let factor = THREE.MathUtils.clamp(this.timer / duration, 0, 1);
			let sineFactor = Utils.easeInOutSine(factor);
			this.factorSimulator.simulate(timeStep);
			
			_evOffset.lerpVectors(this.initialPositionOffset, _evZero, this.factorSimulator.position);
			_evStartAdj.copy(this.startPosition).sub(_evOffset);
			_evLerpPos.lerpVectors(_evStartAdj, this.endPosition, sineFactor);
			this.character.setPosition(_evLerpPos.x, _evLerpPos.y, _evLerpPos.z);

			THREE.Quaternion.slerp(this.startRotation, this.endRotation, this.character.quaternion, this.factorSimulator.position);
		}
	}

	private getEntryAnimations(type: EntityType): any
	{
		switch (type)
		{
			case EntityType.Airplane:
				return {
					[Side.Left]: 'enter_airplane_left',
					[Side.Right]: 'enter_airplane_right',
					end_early: 0.3
				};
			default:
				return {
					[Side.Left]: 'sit_down_left',
					[Side.Right]: 'sit_down_right',
					end_early: 0.0
				};
		}
	}
}