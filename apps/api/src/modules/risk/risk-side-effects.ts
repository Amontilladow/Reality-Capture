import type { Logger } from '@nestjs/common';
import type { RiskService } from './risk.service';
import { RISK_WORTHY_NODE_TYPES } from './risk.service';
import { errorMessage } from '../../common/exceptions/error-message';

type RiskNodeType = typeof RISK_WORTHY_NODE_TYPES[number];

const describe = (err: unknown) => (errorMessage(err));

/**
 * Event-driven incremental risk recalculation, fired after any write that can
 * change an entity's risk signals. It must never fail or slow down the write it
 * follows: errors are logged and swallowed. A service built without RiskService
 * (some unit tests) skips it.
 */
export async function recalcRiskQuietly(
  risk: RiskService | null | undefined,
  logger: Pick<Logger, 'warn'>,
  companyId: string,
  projectId: string,
  nodeType: RiskNodeType,
  entityId: string,
): Promise<void> {
  if (!risk) return;
  try {
    await risk.recalculateForEntity(companyId, projectId, nodeType, entityId);
  } catch (err) {
    logger.warn(`Risk recalculation failed for ${nodeType} ${entityId}: ${describe(err)}`);
  }
}

/**
 * The removal half: fired after a successful delete so the entity's risk, its
 * signals and its graph edges do not outlive it. Same failure policy.
 */
export async function removeRiskQuietly(
  risk: RiskService | null | undefined,
  logger: Pick<Logger, 'warn'>,
  companyId: string,
  nodeType: RiskNodeType,
  entityId: string,
): Promise<void> {
  if (!risk) return;
  try {
    await risk.removeEntityNode(companyId, nodeType, entityId);
  } catch (err) {
    logger.warn(`Risk node removal failed for ${nodeType} ${entityId}: ${describe(err)}`);
  }
}
