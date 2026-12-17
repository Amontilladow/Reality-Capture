import { Module } from '@nestjs/common';
import { QaService } from './qa.service';
import { QaController } from './qa.controller';
import { RiskModule } from '../risk/risk.module';

// Scope: simple pass/fail QA inspections (qa_inspections) at
// /projects/:projectId/qa-inspections. Formal work inspection requests (WIRs),
// NCRs and sign-off live in the sibling qaqc module; this one is the
// lightweight checklist outcome log. Retiring it in favour of qaqc is an
// open product decision, so both stay registered.
@Module({
  imports: [RiskModule],
  controllers: [QaController],
  providers: [QaService],
  exports: [QaService],
})
export class QaModule {}
