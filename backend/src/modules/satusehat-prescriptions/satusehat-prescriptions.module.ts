import { Module } from '@nestjs/common';
import { SatusehatPrescriptionsController } from './satusehat-prescriptions.controller';
import { SatusehatPrescriptionsService } from './satusehat-prescriptions.service';

@Module({
  controllers: [SatusehatPrescriptionsController],
  providers: [SatusehatPrescriptionsService],
})
export class SatusehatPrescriptionsModule {}
