import * as THREE from 'three';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Character } from './Character';
import { EntityType } from '../enums/EntityType';
import { Idle } from './character_states/Idle';

const _veiEntryWorld = new THREE.Vector3();
const _veiTargetWorld = new THREE.Vector3();
const _veiLocalChar = new THREE.Vector3();
const _veiLocalEntry = new THREE.Vector3();
const _veiViewVec = new THREE.Vector3();

export class VehicleEntryInstance
{
	public character: Character;
	public targetSeat: VehicleSeat;
	public entryPoint: THREE.Object3D;
	public wantsToDrive: boolean = false;

	private localWaypoints: THREE.Vector3[] = [];
	private waypointIndex: number = 0;
	private elapsed: number = 0;
	private waypointElapsed: number = 0;

	constructor(character: Character, targetSeat?: VehicleSeat, entryPoint?: THREE.Object3D, wantsToDrive: boolean = false)
	{
		this.character = character;
		if (targetSeat) this.targetSeat = targetSeat;
		if (entryPoint) this.entryPoint = entryPoint;
		this.wantsToDrive = wantsToDrive;

		if (this.targetSeat && this.entryPoint)
		{
			this.computeLocalWaypoints();
		}
	}

	private getClearance(entityType: EntityType): { sideX: number; frontZ: number; rearZ: number; midZ: number }
	{
		switch (entityType)
		{
			case EntityType.Helicopter:
				return { sideX: 1.55, frontZ: 2.35, rearZ: -2.55, midZ: 2.1 };
			case EntityType.Airplane:
				return { sideX: 2.1, frontZ: 3.1, rearZ: -3.6, midZ: 2.8 };
			default:
				// Car chassis half-extents are 1.05 x 2.35; add generous capsule margin so corners are never cut
				return { sideX: 1.85, frontZ: 3.0, rearZ: -3.0, midZ: 2.55 };
		}
	}

	private computeLocalWaypoints(): void
	{
		this.localWaypoints.length = 0;
		this.waypointIndex = 0;

		const vehicleObj = this.targetSeat.vehicle as unknown as THREE.Object3D;
		vehicleObj.updateMatrixWorld(true);

		_veiLocalChar.copy(this.character.position);
		vehicleObj.worldToLocal(_veiLocalChar);

		this.entryPoint.getWorldPosition(_veiEntryWorld);
		_veiLocalEntry.copy(_veiEntryWorld);
		vehicleObj.worldToLocal(_veiLocalEntry);

		const doorSideSign = _veiLocalEntry.x >= 0 ? 1 : -1;
		const charSameSide = _veiLocalChar.x * doorSideSign >= 0.25;
		const { sideX, frontZ, rearZ, midZ } = this.getClearance(this.targetSeat.vehicle.entityType);

		if (!charSameSide && Math.abs(_veiLocalChar.z) < midZ)
		{
			// Opposite side of the vehicle: walk around the closer bumper (front or rear) instead of clipping through the car
			const frontDist = Math.abs(_veiLocalChar.z - frontZ) + Math.abs(_veiLocalEntry.z - frontZ);
			const rearDist = Math.abs(_veiLocalChar.z - rearZ) + Math.abs(_veiLocalEntry.z - rearZ);
			const wrapZ = frontDist <= rearDist ? frontZ : rearZ;

			// Pull slightly outward on the current side first if hugged tightly against the opposite door
			if (Math.abs(_veiLocalChar.x) < sideX - 0.15)
			{
				this.localWaypoints.push(new THREE.Vector3(-doorSideSign * sideX, _veiLocalEntry.y, _veiLocalChar.z));
			}
			// Opposite corner outside the bumper
			this.localWaypoints.push(new THREE.Vector3(-doorSideSign * sideX, _veiLocalEntry.y, wrapZ));
			// Door-side corner outside the bumper
			this.localWaypoints.push(new THREE.Vector3(doorSideSign * sideX, _veiLocalEntry.y, wrapZ));
		}
		else if (!charSameSide)
		{
			// Already past the front/rear bumper, step out laterally to the door side before approaching the door
			const cornerZ = _veiLocalChar.z >= 0 ? Math.max(_veiLocalChar.z, frontZ - 0.1) : Math.min(_veiLocalChar.z, rearZ + 0.1);
			this.localWaypoints.push(new THREE.Vector3(doorSideSign * sideX, _veiLocalEntry.y, cornerZ));
		}
		else if (Math.abs(_veiLocalChar.z) > midZ && _veiLocalChar.x * doorSideSign < sideX - 0.35)
		{
			// Directly in front of/behind the hood or trunk: swing wide around the door-side corner
			const cornerZ = _veiLocalChar.z >= 0 ? frontZ : rearZ;
			this.localWaypoints.push(new THREE.Vector3(doorSideSign * sideX, _veiLocalEntry.y, cornerZ));
		}
	}

	private cancel(): void
	{
		this.character.vehicleEntryInstance = null;
		this.character.setArcadeVelocityTarget(0);
		if (this.character.charState?.canEnterVehicles)
		{
			this.character.setState(new Idle(this.character));
		}
	}

	public update(timeStep: number): void
	{
		if (!this.targetSeat || !this.entryPoint || this.targetSeat.occupiedBy !== null)
		{
			this.cancel();
			return;
		}

		this.elapsed += timeStep;
		this.waypointElapsed += timeStep;

		const vehicleObj = this.targetSeat.vehicle as unknown as THREE.Object3D;
		this.entryPoint.getWorldPosition(_veiEntryWorld);

		// Cancel cleanly if the vehicle moved too far away or walking timed out
		const totalDistToDoor = _veiEntryWorld.distanceTo(this.character.position);
		if (totalDistToDoor > 8.5 || this.elapsed > 6.0)
		{
			this.cancel();
			return;
		}

		// Check whether character is already close on the door's side -> start door-open animation
		_veiLocalChar.copy(this.character.position);
		vehicleObj.worldToLocal(_veiLocalChar);
		_veiLocalEntry.copy(_veiEntryWorld);
		vehicleObj.worldToLocal(_veiLocalEntry);
		const doorSideSign = _veiLocalEntry.x >= 0 ? 1 : -1;
		const charSameSide = _veiLocalChar.x * doorSideSign >= 0.25;

		_veiViewVec.subVectors(_veiEntryWorld, this.character.position);
		const heightDifference = Math.abs(_veiViewVec.y);
		const doorHorizDist = Math.hypot(_veiViewVec.x, _veiViewVec.z);

		if (
			this.character.charState?.canEnterVehicles &&
			this.waypointIndex >= this.localWaypoints.length &&
			charSameSide &&
			doorHorizDist < 1.35 &&
			heightDifference < 2.2
		)
		{
			this.character.enterVehicle(this.targetSeat, this.entryPoint);
			return;
		}

		// Follow current bumper waypoint, or directly target the door once clear of the vehicle body
		if (this.waypointIndex < this.localWaypoints.length)
		{
			_veiTargetWorld.copy(this.localWaypoints[this.waypointIndex]);
			vehicleObj.localToWorld(_veiTargetWorld);

			const wpDist = Math.hypot(_veiTargetWorld.x - this.character.position.x, _veiTargetWorld.z - this.character.position.z);
			if (wpDist < 0.45 || this.waypointElapsed > 1.8)
			{
				this.waypointIndex++;
				this.waypointElapsed = 0;
			}
		}
		else
		{
			_veiTargetWorld.copy(_veiEntryWorld);
		}

		_veiViewVec.subVectors(_veiTargetWorld, this.character.position);
		_veiViewVec.y = 0;
		if (_veiViewVec.lengthSq() > 1e-4)
		{
			this.character.setOrientation(_veiViewVec);
			this.character.setArcadeVelocityTarget(0.95);
		}
	}
}