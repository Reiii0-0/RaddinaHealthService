import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { OutletsController } from './outlets.controller';

@Module({
  imports: [AuthModule, MailModule],
  controllers: [OutletsController],
})
export class OutletsModule {}
