import { IsIn, IsString, Length, Matches, ValidateIf } from 'class-validator';
import type { GoalCategory, GoalStatus, UpdateGoalDTO } from '../../../../packages/shared/src/types';
import { IsCivilDate } from '../common/validation';

const categories = ['pessoal', 'trabalho', 'financeiro', 'saude', 'estudo'] as const;
const priorities = ['baixa', 'media', 'alta'] as const;
const statuses = ['ACTIVE', 'COMPLETED', 'PAUSED', 'CANCELLED'] as const;

class GoalDetails {
  @ValidateIf((_, value) => value != null)
  @IsString({ message: 'A descrição deve ser um texto.' })
  description?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(categories, { message: 'Escolha uma categoria de meta válida.' })
  category?: GoalCategory;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(priorities, { message: 'Escolha uma prioridade válida.' })
  priority?: UpdateGoalDTO['priority'];

  @ValidateIf((_, value) => value != null)
  @IsCivilDate({ message: 'Informe um prazo válido no formato AAAA-MM-DD.' })
  deadline?: string | null;
}

export class CreateGoalBody extends GoalDetails {
  @IsString({ message: 'O título deve ser um texto.' })
  @Length(1, 200, { message: 'Informe um título de 1 a 200 caracteres.' })
  @Matches(/\S/, { message: 'Informe um título.' })
  title!: string;
}

export class UpdateGoalBody extends GoalDetails {
  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: 'O título deve ser um texto.' })
  @Length(1, 200, { message: 'Informe um título de 1 a 200 caracteres.' })
  @Matches(/\S/, { message: 'Informe um título.' })
  title?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(statuses, { message: 'Escolha um estado de meta válido.' })
  status?: GoalStatus;
}

export class CreateMilestoneBody {
  @IsString({ message: 'O título deve ser um texto.' })
  @Length(1, 200, { message: 'Informe um título de 1 a 200 caracteres.' })
  @Matches(/\S/, { message: 'Informe um título.' })
  title!: string;

  @ValidateIf((_, value) => value != null)
  @IsCivilDate({ message: 'Informe um prazo válido no formato AAAA-MM-DD.' })
  deadline?: string | null;
}
