import
{
	CharacterStateBase,
	JumpIdle,
	Sprint,
	Walk,
} from './_stateLibrary';
import { ICharacterState } from '../../interfaces/ICharacterState';
import { Character } from '../Character';

export class Idle extends CharacterStateBase implements ICharacterState
{
	constructor(character: Character)
	{
		super(character);

		this.character.velocitySimulator.damping = 0.6;
		this.character.velocitySimulator.mass = 10;

		this.character.setArcadeVelocityTarget(0);
		this.playAnimation('idle', 0.1);
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		if (this.getHorizontalInputMagnitude() > 0.1)
		{
			if (this.character.actions.run.isPressed)
			{
				this.character.setState(new Sprint(this.character));
			}
			else
			{
				this.character.setState(new Walk(this.character));
			}
			return;
		}

		this.fallInAir();
	}
	public onInputChange(): void
	{
		super.onInputChange();
		if (this.character.charState !== this) return;
		
		if (this.character.actions.jump.justPressed)
		{
			this.character.setState(new JumpIdle(this.character));
		}

		if (this.anyDirection())
		{
			if (this.character.velocity.length() > 0.5)
			{
				this.character.setState(new Walk(this.character));
			}
			else
			{
				this.setAppropriateStartWalkState();
			}
		}
	}
}