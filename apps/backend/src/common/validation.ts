import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isCivilDate } from './is-civil-date';

export function IsCivilDate(options?: ValidationOptions): PropertyDecorator {
  return (target, key) => {
    registerDecorator({
      target: target.constructor,
      propertyName: String(key),
      name: 'isCivilDate',
      options,
      validator: {
        validate: isCivilDate,
        defaultMessage: ({ property }) => property + ' deve ser uma data válida no formato AAAA-MM-DD.',
      },
    });
  };
}
