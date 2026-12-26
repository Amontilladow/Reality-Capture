import { Module } from '@nestjs/common';
import { ConvertController } from './convert.controller';
import { ConvertService } from './convert.service';
import { PdfForgeController } from './pdf-forge.controller';
import { PdfForgeService } from './pdf-forge.service';

// Toolbox file tools that run on the AI service: the Magical converter and PDF Forge.
@Module({
  controllers: [ConvertController, PdfForgeController],
  providers: [ConvertService, PdfForgeService],
})
export class ConvertModule {}
