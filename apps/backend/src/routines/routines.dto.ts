import { IsBoolean, IsInt, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';
import type {
  CreateRoutineDTO, RoutineFrequency, UpdateRoutineDTO,
} from '../../../../packages/shared/src/types';

import { routineFrequencyPattern } from './occurs-on';
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

class RoutineSettings {
  @ValidateIf((_, value) => value !== undefined)
  @Matches(routineFrequencyPattern, { message: 'Escolha uma frequência válida ou selecione os dias da semana.' })
  frequency?: RoutineFrequency;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt({ message: 'A duração deve ser um número inteiro de minutos.' })
  @Min(5, { message: 'A duração mínima é de 5 minutos.' })
  @Max(1440, { message: 'A duração máxima é de 1440 minutos.' })
  duration?: number;
}

export class CreateRoutineBody extends RoutineSettings implements CreateRoutineDTO {
  @IsString({ message: 'O título deve ser um texto.' })
  @Length(1, 200, { message: 'Informe um título de 1 a 200 caracteres.' })
  @Matches(/\S/, { message: 'Informe um título.' })
  title!: string;

  @Matches(clockTime, { message: 'Informe a hora no formato HH:mm.' })
  time!: string;
}

export class UpdateRoutineBody extends RoutineSettings implements UpdateRoutineDTO {
  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: 'O título deve ser um texto.' })
  @Length(1, 200, { message: 'Informe um título de 1 a 200 caracteres.' })
  @Matches(/\S/, { message: 'Informe um título.' })
  title?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(clockTime, { message: 'Informe a hora no formato HH:mm.' })
  time?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean({ message: 'O estado ativo deve ser verdadeiro ou falso.' })
  active?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  resumeOn?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean({ message: 'O estado adaptável deve ser verdadeiro ou falso.' })
  adaptable?: boolean;
}
