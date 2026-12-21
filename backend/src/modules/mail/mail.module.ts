import { Module } from '@nestjs/common';
import { MailService } from './mail.service';
import { NotificationsController } from './notifications.controller';
import { NotificationHistoryService } from './notification-history.service';

@Module({
  controllers: [NotificationsController],
  providers: [MailService, NotificationHistoryService],
  exports: [MailService],
})
export class MailModule {}
