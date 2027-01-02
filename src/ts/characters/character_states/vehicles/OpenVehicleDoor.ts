import * as THREE from 'three';
import
{
	CharacterStateBase,
} from '../_stateLibrary';
import { Character } from '../../Character';
import { VehicleSeat } from '../../../vehicles/VehicleSeat';
import { Side } from '../../../enums/Side';
import { EnteringVehicle } from './EnteringVehicle';
import * as Utils from '../../../core/FunctionLibrary';
import { SpringSimulator } from '../../../physics/spring_simulation/SpringSimulator';

const _ovdLerpPos = new THREE.Vector3();
const _ovdWorldPos = new THREE.Vector3();
const _ovdWorldQuat = new THREE.Quaternion();
const _ovdVehicleQuatInv = new THREE.Quaternion();

export class OpenVehicleDoor extends CharacterStateBase
{
	private seat: VehicleSeat;
	private entryPoint: THREE.Object3D;
	private hasOpenedDoor: boolean = false;

	private startPosition: THREE.Vector3 = new THREE.Vector3();
	private endPosition: THREE.Vector3 = new THREE.Vector3();
	private startRotation: THREE.Quaternion = new THREE.Quaternion();
	private endRotation: THREE.Quaternion = new THREE.Quaternion();

	private factorSimluator: SpringSimulator;

	constructor(character: Character, seat: VehicleSeat, entryPoint: THREE.Object3D)
	{
		super(character);

		this.canFindVehiclesToEnter = false;
		this.seat = seat;
		this.entryPoint = entryPoint;

		const side = Utils.detectRelativeSide(entryPoint, seat.seatPointObject);
		if (side === Side.Right)
		{
			this.playAnimation('open_door_standing_right', 0.1);
		}
		else
		{
			this.playAnimation('open_door_standing_left', 0.1);
		}
		if (!this.animationLength || this.animationLength <= 0)
		{
			this.animationLength = 0.58;
		}

		const vehicleObj = this.seat.vehicle as unknown as THREE.Object3D;
		this.character.resetVelocity();
		this.character.tiltContainer.rotation.z = 0;
		this.character.tiltContainer.position.y = 0;
		this.character.rotateModel();
		this.character.setPhysicsEnabled(false);

		vehicleObj.updateMatrixWorld(true);
		this.character.updateMatrixWorld(true);
		vehicleObj.attach(this.character);

		this.startPosition.copy(this.character.position);
		this.entryPoint.getWorldPosition(_ovdWorldPos);
		vehicleObj.worldToLocal(_ovdWorldPos);
		this.endPosition.copy(_ovdWorldPos);
		this.endPosition.y += 0.53;

		this.startRotation.copy(this.character.quaternion);
		vehicleObj.getWorldQuaternion(_ovdVehicleQuatInv).inverse();
		this.entryPoint.getWorldQuaternion(_ovdWorldQuat);
		this.endRotation.copy(_ovdVehicleQuatInv).multiply(_ovdWorldQuat);

		this.factorSimluator = new SpringSimulator(60, 10, 0.5);
		this.factorSimluator.target = 1;
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		if (this.timer > 0.18 && !this.hasOpenedDoor)
		{
			this.hasOpenedDoor = true;
			this.seat.door?.open();
		}

		if (this.animationEnded(timeStep))
		{
			this.character.setPosition(this.endPosition.x, this.endPosition.y, this.endPosition.z);
			this.character.quaternion.copy(this.endRotation);
			if (!this.hasOpenedDoor)
			{
				this.hasOpenedDoor = true;
				this.seat.door?.open();
			}
			this.character.setState(new EnteringVehicle(this.character, this.seat, this.entryPoint));
		}
		else
		{
			const duration = Math.max(0.05, this.animationLength);
			const factor = THREE.MathUtils.clamp(this.timer / duration, 0, 1);
			const smoothFactor = Utils.easeInOutSine(factor);

			_ovdLerpPos.lerpVectors(this.startPosition, this.endPosition, smoothFactor);
			this.character.setPosition(_ovdLerpPos.x, _ovdLerpPos.y, _ovdLerpPos.z);

			THREE.Quaternion.slerp(this.startRotation, this.endRotation, this.character.quaternion, smoothFactor);
		}
	}
}