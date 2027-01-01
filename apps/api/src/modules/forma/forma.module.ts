import { Module } from '@nestjs/common';
import { FormaController } from './forma.controller';
import { FormaService } from './forma.service';

@Module({ controllers: [FormaController], providers: [FormaService] })
export class FormaModule {}
