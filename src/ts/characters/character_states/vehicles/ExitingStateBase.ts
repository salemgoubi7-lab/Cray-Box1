import * as THREE from 'three';
import * as Utils from '../../../core/FunctionLibrary';

import
{
	CharacterStateBase,
} from '../_stateLibrary';
import { Character } from '../../Character';
import { VehicleSeat } from '../../../vehicles/VehicleSeat';
import { IControllable } from '../../../interfaces/IControllable';
import { Vehicle } from 'src/ts/vehicles/Vehicle';

const _esbForward = new THREE.Vector3();
const _esbPos = new THREE.Vector3();
const _esbTarget = new THREE.Vector3();
const _esbUp = new THREE.Vector3(0, 1, 0);
const _esbLookMat = new THREE.Matrix4();
const _esbWorldQuat = new THREE.Quaternion();
const _esbVehicleQuatInv = new THREE.Quaternion();

export abstract class ExitingStateBase extends CharacterStateBase
{
	protected vehicle: IControllable;
	protected seat: VehicleSeat;
	protected startPosition: THREE.Vector3 = new THREE.Vector3();
	protected endPosition: THREE.Vector3 = new THREE.Vector3();
	protected startRotation: THREE.Quaternion = new THREE.Quaternion();
	protected endRotation: THREE.Quaternion = new THREE.Quaternion();
	protected exitPoint: THREE.Object3D;

	constructor(character: Character, seat: VehicleSeat)
	{
		super(character);

		this.canFindVehiclesToEnter = false;
		this.canLeaveVehicles = false;
		this.seat = seat;
		this.vehicle = seat.vehicle;

		this.seat.door?.open();

		this.startPosition.copy(this.character.position);
		this.startRotation.copy(this.character.quaternion);
	}

	public detachCharacterFromVehicle(): void
	{
		this.character.stopControllingVehicle();
		this.character.world.graphicsWorld.attach(this.character);
		this.character.getWorldPosition(_esbPos);

		// Snap feet cleanly onto the road/terrain surface on exit (prevents falling through slopes/roads)
		const surfaceY = this.character.world && typeof this.character.world.getTerrainHeightAt === 'function'
			? this.character.world.getTerrainHeightAt(_esbPos.x, _esbPos.z)
			: _esbPos.y - this.character.rayCastLength;
		const waterY = this.character.world && typeof this.character.world.waterLevel === 'number'
			? this.character.world.waterLevel
			: 0;
		const minStandY = Math.max(surfaceY, waterY) + this.character.rayCastLength + 0.06;
		const finalY = _esbPos.y < minStandY ? minStandY : _esbPos.y;

		this.character.tiltContainer.rotation.z = 0;
		this.character.tiltContainer.position.y = 0;
		this.character.resetVelocity();
		this.character.setPhysicsEnabled(true);
		this.character.setPosition(_esbPos.x, finalY, _esbPos.z);
		this.character.position.set(_esbPos.x, finalY, _esbPos.z);
		this.character.resetOrientation();
		this.character.inputReceiverUpdate(0);
		this.character.characterCapsule.body.velocity.copy((this.vehicle as unknown as Vehicle).rayCastVehicle.chassisBody.velocity);
		this.character.feetRaycast();
	}

	public updateEndRotation(): void
	{
		if (!this.exitPoint) return;

		const vehicleObj = this.vehicle as unknown as THREE.Object3D;
		_esbForward.set(0, 0, 1);
		this.exitPoint.getWorldQuaternion(_esbWorldQuat);
		_esbForward.applyQuaternion(_esbWorldQuat);
		_esbForward.y = 0;
		if (_esbForward.lengthSq() < 1e-6) return;
		_esbForward.normalize();

		_esbPos.set(0, 0, 0);
		_esbTarget.copy(_esbForward);
		_esbLookMat.lookAt(_esbTarget, _esbPos, _esbUp);
		_esbWorldQuat.setFromRotationMatrix(_esbLookMat);

		vehicleObj.getWorldQuaternion(_esbVehicleQuatInv).inverse();
		this.endRotation.copy(_esbVehicleQuatInv).multiply(_esbWorldQuat);
	}
}