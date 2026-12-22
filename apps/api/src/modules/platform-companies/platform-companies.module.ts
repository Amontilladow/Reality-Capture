import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformCompaniesController } from './platform-companies.controller';
import { PlatformCompaniesService } from './platform-companies.service';

@Module({ imports: [AuthModule], controllers: [PlatformCompaniesController], providers: [PlatformCompaniesService] })
export class PlatformCompaniesModule {}
