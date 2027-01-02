import * as THREE from 'three';
import * as Utils from '../../../core/FunctionLibrary';

import { Character } from '../../Character';
import { Side } from '../../../enums/Side';
import { VehicleSeat } from '../../../vehicles/VehicleSeat';
import { Idle } from '../Idle';
import { CloseVehicleDoorOutside } from './CloseVehicleDoorOutside';
import { Vehicle } from 'src/ts/vehicles/Vehicle';
import { Falling } from '../Falling';
import { DropRolling } from '../DropRolling';
import { ExitingStateBase } from './ExitingStateBase';

const _exLerpPos = new THREE.Vector3();
const _exWorldPos = new THREE.Vector3();

export class ExitingVehicle extends ExitingStateBase
{
	constructor(character: Character, seat: VehicleSeat)
	{
		super(character, seat);

		this.exitPoint = seat.entryPoints[0];

		const vehicleObj = this.vehicle as unknown as THREE.Object3D;
		vehicleObj.updateMatrixWorld(true);
		this.exitPoint.getWorldPosition(_exWorldPos);
		vehicleObj.worldToLocal(_exWorldPos);
		this.endPosition.copy(_exWorldPos);
		this.endPosition.y += 0.52;

		const side = Utils.detectRelativeSide(seat.seatPointObject, this.exitPoint);
		if (side === Side.Left)
		{
			this.playAnimation('stand_up_left', 0.1);
		}
		else
		{
			this.playAnimation('stand_up_right', 0.1);
		}
		if (!this.animationLength || this.animationLength <= 0)
		{
			this.animationLength = 0.58;
		}
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		if (this.animationEnded(timeStep))
		{
			this.character.setPosition(this.endPosition.x, this.endPosition.y, this.endPosition.z);
			this.updateEndRotation();
			this.character.quaternion.copy(this.endRotation);
			this.detachCharacterFromVehicle();

			if (this.seat.door)
			{
				this.seat.door.physicsEnabled = true;
			}

			if (!this.character.rayHasHit)
			{
				this.character.setState(new Falling(this.character));
				this.character.leaveSeat();
			}
			else if ((this.vehicle as unknown as Vehicle).collision.velocity.length() > 3.5)
			{
				this.character.setState(new DropRolling(this.character));
				this.character.leaveSeat();
			}
			else if (this.anyDirection() || this.seat.door === undefined)
			{
				this.seat.door?.close();
				this.character.setState(new Idle(this.character));
				this.character.leaveSeat();
			}
			else
			{
				this.character.setState(new CloseVehicleDoorOutside(this.character, this.seat));
			}
		}
		else
		{
			// Keep door smoothly open while stepping out
			if (this.seat.door)
			{
				this.seat.door.physicsEnabled = false;
				this.seat.door.open();
			}

			// Position
			const factor = THREE.MathUtils.clamp(this.timer / Math.max(0.05, this.animationLength), 0, 1);
			const smoothFactor = Utils.easeInOutSine(factor);
			_exLerpPos.lerpVectors(this.startPosition, this.endPosition, smoothFactor);
			this.character.setPosition(_exLerpPos.x, _exLerpPos.y, _exLerpPos.z);

			// Rotation
			this.updateEndRotation();
			THREE.Quaternion.slerp(this.startRotation, this.endRotation, this.character.quaternion, smoothFactor);
		}
	}
}