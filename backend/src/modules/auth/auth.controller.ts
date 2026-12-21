import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AuthConfigDto,
  AuthTokenResponseDto,
  AuthUserDto,
  StaffInvitationDetailsDto,
} from '@shared/api-contracts';
import {
  CurrentUser,
  JwtAuthGuard,
  JwtUserPayload,
  Public,
} from '../../common';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { RegisterDto } from './dto/register.dto';
import { UpdateMyBioDto } from './dto/update-my-bio.dto';
import { AcceptStaffInvitationRequestDto } from './dto/accept-staff-invitation.dto';
import { CentralWorkspace } from '../../common/decorators/central-workspace.decorator';

@Controller('api/v1/auth')
@CentralWorkspace()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Get('config')
  @HttpCode(HttpStatus.OK)
  getAuthConfig(): AuthConfigDto {
    return this.authService.getAuthConfig();
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() dto: RegisterDto): Promise<AuthTokenResponseDto> {
    return this.authService.register(dto);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('staff-invitations/:token')
  @HttpCode(HttpStatus.OK)
  async getStaffInvitation(
    @Param('token') token: string,
  ): Promise<StaffInvitationDetailsDto> {
    return this.authService.getStaffInvitation(token);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('staff-invitations/:token/accept')
  @HttpCode(HttpStatus.CREATED)
  async acceptStaffInvitation(
    @Param('token') token: string,
    @Body() dto: AcceptStaffInvitationRequestDto,
  ): Promise<AuthTokenResponseDto> {
    return this.authService.acceptStaffInvitation(token, dto.password);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto): Promise<AuthTokenResponseDto> {
    return this.authService.login(dto);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshDto): Promise<AuthTokenResponseDto> {
    return this.authService.refresh(dto.refreshToken);
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @CurrentUser() user: JwtUserPayload,
    @Body() body?: { refreshToken?: string },
  ): Promise<{ message: string }> {
    return this.authService.logout(user.id, body?.refreshToken);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  @HttpCode(HttpStatus.OK)
  async getMe(@CurrentUser() user: JwtUserPayload): Promise<AuthUserDto> {
    return this.authService.getMe(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('me')
  @HttpCode(HttpStatus.OK)
  async updateMyBio(
    @CurrentUser() user: JwtUserPayload,
    @Body() dto: UpdateMyBioDto,
  ): Promise<AuthUserDto> {
    return this.authService.updateMyBio(user.id, dto.bio);
  }
}
