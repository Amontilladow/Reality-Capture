import { Module } from '@nestjs/common';
import { QaInspectionsService } from './qa-inspections.service';
import { QaInspectionsController } from './qa-inspections.controller';
import { RiskModule } from '../risk/risk.module';

// Scope: simple pass/fail QA inspections (qa_inspections) at
// /projects/:projectId/qa-inspections. Formal work inspection requests (WIRs),
// NCRs and sign-off live in the sibling qaqc module; this one is the
// lightweight checklist outcome log. Retiring it in favour of qaqc is an
// open product decision, so both stay registered.
@Module({
  imports: [RiskModule],
  controllers: [QaInspectionsController],
  providers: [QaInspectionsService],
  exports: [QaInspectionsService],
})
export class QaInspectionsModule {}
