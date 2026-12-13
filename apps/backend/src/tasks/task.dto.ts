import { IsBoolean, IsIn, IsOptional, IsString, Length, Matches, ValidateIf } from 'class-validator';
import { IsCivilDate } from '../common/validation';
import type { TaskStatus } from '../../../../packages/shared/src/types';

export const TASK_STATUSES = ['ACTIVE', 'COMPLETED', 'CANCELLED'] as const;

export class CreateTaskBody {
  @IsString({ message: 'O título deve ser um texto.' })
  @Length(1, 200, { message: 'O título deve ter de 1 a 200 caracteres.' })
  @Matches(/\S/, { message: 'O título não pode conter apenas espaços.' })
  title: string;

  @IsOptional()
  @IsString({ message: 'A descrição deve ser um texto.' })
  description?: string | null;

  @IsOptional()
  @IsCivilDate()
  date?: string | null;

  @IsOptional()
  @IsString({ message: 'O identificador da meta deve ser um texto.' })
  goalId?: string | null;

  @IsOptional()
  @IsString({ message: 'O identificador do marco deve ser um texto.' })
  milestoneId?: string | null;
}

export class UpdateTaskBody {
  @ValidateIf(body => body.title !== undefined)
  @IsString({ message: 'O título deve ser um texto.' })
  @Length(1, 200, { message: 'O título deve ter de 1 a 200 caracteres.' })
  @Matches(/\S/, { message: 'O título não pode conter apenas espaços.' })
  title?: string;

  @IsOptional()
  @IsString({ message: 'A descrição deve ser um texto.' })
  description?: string | null;

  @IsOptional()
  @IsCivilDate()
  date?: string | null;

  @ValidateIf(body => body.status !== undefined)
  @IsIn(TASK_STATUSES, { message: 'O status deve ser ACTIVE, COMPLETED ou CANCELLED.' })
  status?: TaskStatus;

  @ValidateIf(body => body.completed !== undefined)
  @IsBoolean({ message: 'O estado de conclusão deve ser booleano.' })
  completed?: boolean;
}
