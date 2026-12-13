import { IsString, Length, Matches } from 'class-validator';
import type { CreateAppointmentDTO } from '../../../../packages/shared/src/types';
import { IsCivilDate } from '../common/validation';

export const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const APPOINTMENT_REQUEST_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export class AppointmentBody implements CreateAppointmentDTO {
  @IsString({ message: 'O título deve ser um texto.' })
  @Length(1, 200, { message: 'Informe um título de 1 a 200 caracteres.' })
  @Matches(/\S/, { message: 'Informe um título.' })
  title!: string;

  @IsCivilDate({ message: 'Informe uma data válida no formato AAAA-MM-DD.' })
  date!: string;

  @Matches(CLOCK_TIME, { message: 'Informe a hora de início no formato HH:mm.' })
  startTime!: string;

  @Matches(CLOCK_TIME, { message: 'Informe a hora de término no formato HH:mm.' })
  endTime!: string;
}

export class ManualAppointmentBody extends AppointmentBody {
  @Matches(APPOINTMENT_REQUEST_ID, { message: 'Identificador de criação inválido.' })
  requestId!: string;
}
