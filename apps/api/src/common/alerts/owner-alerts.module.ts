import { Global, Module } from '@nestjs/common';
import { OwnerAlertsService } from './owner-alerts.service';

@Global()
@Module({ providers: [OwnerAlertsService], exports: [OwnerAlertsService] })
export class OwnerAlertsModule {}
