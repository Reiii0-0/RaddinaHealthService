import { Controller, Get, Module, Param, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { KfaService } from './kfa.service';

@Controller('api/v1/kfa/products')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
class KfaController {
  constructor(private readonly kfa: KfaService) {}

  @Get()
  search(@Query('q') q?: string, @Query('page') page?: string) {
    return this.kfa.search(q, page);
  }

  @Get(':code')
  detail(@Param('code') code: string) {
    return this.kfa.detail(code);
  }
}

@Module({ controllers: [KfaController], providers: [KfaService], exports: [KfaService] })
export class KfaModule {}
