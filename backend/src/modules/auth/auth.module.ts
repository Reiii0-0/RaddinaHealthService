import { Module } from '@nestjs/common';
import { jwtSecret } from '../../common/auth-config';
import { JwtModule } from '@nestjs/jwt';
import {
  ActiveSipaGuard,
  JwtAuthGuard,
  RolesGuard,
} from '../../common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  imports: [
    JwtModule.register({
      global: true,
      secret: jwtSecret('access'),
      signOptions: {
        expiresIn: 900,
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard, RolesGuard, ActiveSipaGuard],
  exports: [AuthService, JwtModule, JwtAuthGuard, RolesGuard, ActiveSipaGuard],
})
export class AuthModule {}
