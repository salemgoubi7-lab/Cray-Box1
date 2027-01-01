import
{
	CharacterStateBase,
} from '../_stateLibrary';
import { Character } from '../../Character';
import { VehicleSeat } from '../../../vehicles/VehicleSeat';
import { Side } from '../../../enums/Side';
import { Idle } from '../Idle';
import { Walk } from '../Walk';
import { Sprint } from '../Sprint';
import * as Utils from '../../../core/FunctionLibrary';

export class CloseVehicleDoorOutside extends CharacterStateBase
{
	private seat: VehicleSeat;
	private hasClosedDoor: boolean = false;

	constructor(character: Character, seat: VehicleSeat)
	{
		super(character);

		this.seat = seat;
		this.canFindVehiclesToEnter = false;

		const side = seat.door?.doorObject
			? Utils.detectRelativeSide(seat.seatPointObject, seat.door.doorObject)
			: Side.Left;
		if (side === Side.Right)
		{
			this.playAnimation('close_door_standing_left', 0.1);
		}
		else
		{
			this.playAnimation('close_door_standing_right', 0.1);
		}
		if (!this.animationLength || this.animationLength <= 0)
		{
			this.animationLength = 0.83;
		}
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		if (this.timer > 0.3 && !this.hasClosedDoor)
		{
			this.hasClosedDoor = true;
			this.seat.door?.close();
		}

		if (this.animationEnded(timeStep))
		{
			if (!this.hasClosedDoor)
			{
				this.hasClosedDoor = true;
				this.seat.door?.close();
			}
			this.character.leaveSeat();
			this.character.setState(new Idle(this.character));
		}
	}

	public onInputChange(): void
	{
		if (this.anyDirection())
		{
			if (!this.hasClosedDoor)
			{
				this.hasClosedDoor = true;
				this.seat.door?.close();
			}
			this.character.leaveSeat();
			if (this.character.actions.run.isPressed)
			{
				this.character.setState(new Sprint(this.character));
			}
			else
			{
				this.character.setState(new Walk(this.character));
			}
		}
	}
}