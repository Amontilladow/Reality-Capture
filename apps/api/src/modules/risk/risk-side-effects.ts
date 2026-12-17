import { Injectable, Logger, Optional } from '@nestjs/common';
import { RiskService, RISK_WORTHY_NODE_TYPES } from './risk.service';
import { errorMessage } from '../../common/exceptions/error-message';

export type RiskNodeType = typeof RISK_WORTHY_NODE_TYPES[number];

/**
 * The narrow side of the Risk Engine that domain services need: keep an
 * entity's risk in step after a write, and drop it after a delete. Domain
 * services depend on this instead of the whole RiskService.
 *
 * Neither call may fail or slow down the write it follows beyond the awaited
 * recalculation: errors are logged and swallowed. `RiskEntitySync.disabled`
 * is the no-op instance services default to when built without the Risk
 * Engine (unit tests that construct a service directly).
 */
@Injectable()
export class RiskEntitySync {
  static readonly disabled = new RiskEntitySync();
  private readonly logger = new Logger(RiskEntitySync.name);

  constructor(@Optional() private readonly risk?: RiskService) {}

  async recalc(companyId: string, projectId: string, nodeType: RiskNodeType, entityId: string): Promise<void> {
    if (!this.risk) return;
    try {
      await this.risk.recalculateForEntity(companyId, projectId, nodeType, entityId);
    } catch (err) {
      this.logger.warn(`Risk recalculation failed for ${nodeType} ${entityId}: ${errorMessage(err)}`);
    }
  }

  async remove(companyId: string, nodeType: RiskNodeType, entityId: string): Promise<void> {
    if (!this.risk) return;
    try {
      await this.risk.removeEntityNode(companyId, nodeType, entityId);
    } catch (err) {
      this.logger.warn(`Risk node removal failed for ${nodeType} ${entityId}: ${errorMessage(err)}`);
    }
  }
}
