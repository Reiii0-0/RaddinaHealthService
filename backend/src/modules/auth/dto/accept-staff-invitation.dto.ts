import { IsString, MaxLength, MinLength } from 'class-validator';
import type { AcceptStaffInvitationDto } from '@shared/api-contracts';

export class AcceptStaffInvitationRequestDto implements AcceptStaffInvitationDto {
  @IsString()
  @MinLength(8, {
    message: 'Pembuatan akun gagal karena kata sandi kurang dari 8 karakter. Gunakan kata sandi minimal 8 karakter.',
  })
  @MaxLength(128, {
    message: 'Pembuatan akun gagal karena kata sandi melebihi 128 karakter. Gunakan kata sandi antara 8 sampai 128 karakter.',
  })
  password!: string;
}
