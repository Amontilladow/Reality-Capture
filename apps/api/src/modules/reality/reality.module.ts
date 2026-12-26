import { Module } from '@nestjs/common';
import { RealityController } from './reality.controller';
import { RealityService } from './reality.service';

@Module({ controllers: [RealityController], providers: [RealityService] })
export class RealityModule {}
