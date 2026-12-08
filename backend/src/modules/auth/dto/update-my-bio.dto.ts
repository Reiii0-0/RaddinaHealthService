import {
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class UpdateMyBioDto {
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsString({ message: 'Bio harus berupa teks.' })
  @MaxLength(500, { message: 'Bio maksimal 500 karakter.' })
  bio!: string | null;
}
