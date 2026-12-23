import type { RiskDataAvailability } from '../../lib/api/risk.api';
import { connected } from './riskIntelLabels';

// One line of record counts per source the risk engine reads.
export function RiskDataSources({ availability }: { availability: RiskDataAvailability }) {
  return (
    <p className="text-xs text-ink-500 flex flex-wrap gap-x-6 gap-y-2">
      <span>RFIs {availability.rfisAvailable}</span>
      <span>Issues {availability.issuesAvailable}</span>
      <span>Snag items {availability.snagItemsAvailable}</span>
      <span>QA inspections {availability.qaInspectionsAvailable}</span>
      <span>NCRs {availability.qaqcRecordsAvailable}</span>
      <span>Drawings {availability.drawingsAvailable}</span>
      <span>Submittals {availability.submittalsAvailable}</span>
      {/* Data sources that aren't connected say nothing a reader
          can act on, so only connected ones are listed. */}
      {connected(availability.bimElementRelationships) && <span>BIM relationships: {availability.bimElementRelationships}</span>}
      {connected(availability.programmeData) && <span className="max-w-measure">Programme data: {availability.programmeData}</span>}
      {connected(availability.procurementData) && <span className="max-w-measure">Procurement data: {availability.procurementData}</span>}
    </p>
  );
}
