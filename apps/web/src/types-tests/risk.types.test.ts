import { describe, it, expect } from 'vitest';
import {
  RISK_NODE_TYPES,
  UNSUPPORTED_RISK_NODE_TYPES,
  RISK_RELATIONSHIP_TYPES,
  RISK_EDGE_SOURCES,
  RISK_DISCIPLINES,
  ISSUE_DISCIPLINE_TO_RISK_DISCIPLINE,
  RFI_DISCIPLINE_TO_RISK_DISCIPLINE,
  RFI_SIGNAL_TYPES,
  ISSUE_SIGNAL_TYPES,
  SNAG_SIGNAL_TYPES,
  SUBMITTAL_SIGNAL_TYPES,
  DESIGN_SIGNAL_TYPES,
  QUALITY_SIGNAL_TYPES,
  QAQC_SIGNAL_TYPES,
  CLUSTER_SIGNAL_TYPES,
  RISK_SIGNAL_TYPES,
  DEFAULT_RISK_SCORING_WEIGHTS,
  DEFAULT_RISK_LEVEL_THRESHOLDS,
  scoreToRiskLevel,
  RISK_MATRIX_LEVELS,
  DEFAULT_RISK_MATRIX_THRESHOLDS,
  scoreToMatrixLevel,
  RISK_DRIVERS,
  RISK_DRIVER_LABELS,
  computeConfidenceLevel,
} from '../../../../packages/types/src/risk.types';
import { ISSUE_DISCIPLINES } from '../../../../packages/types/src/issue.types';
import { RFI_DISCIPLINES } from '../../../../packages/types/src/rfi.types';

describe('risk.types vocabularies', () => {
  it('node, relationship and edge-source lists are unique', () => {
    for (const list of [RISK_NODE_TYPES, RISK_RELATIONSHIP_TYPES, RISK_EDGE_SOURCES, RISK_DISCIPLINES, RISK_DRIVERS]) {
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it('unsupported node types are real node types', () => {
    expect(UNSUPPORTED_RISK_NODE_TYPES).toEqual(['programme_activity', 'material']);
    for (const t of UNSUPPORTED_RISK_NODE_TYPES) expect(RISK_NODE_TYPES).toContain(t);
  });

  it('maps every issue discipline to a risk discipline', () => {
    expect(Object.keys(ISSUE_DISCIPLINE_TO_RISK_DISCIPLINE).sort()).toEqual([...ISSUE_DISCIPLINES].sort());
    for (const v of Object.values(ISSUE_DISCIPLINE_TO_RISK_DISCIPLINE)) expect(RISK_DISCIPLINES).toContain(v);
    expect(ISSUE_DISCIPLINE_TO_RISK_DISCIPLINE.ARC).toBe('ARCHITECTURAL');
    expect(ISSUE_DISCIPLINE_TO_RISK_DISCIPLINE.ELE).toBe('ELECTRICAL');
  });

  it('maps every RFI discipline to a risk discipline', () => {
    expect(Object.keys(RFI_DISCIPLINE_TO_RISK_DISCIPLINE).sort()).toEqual([...RFI_DISCIPLINES].sort());
    for (const v of Object.values(RFI_DISCIPLINE_TO_RISK_DISCIPLINE)) expect(RISK_DISCIPLINES).toContain(v);
    expect(RFI_DISCIPLINE_TO_RISK_DISCIPLINE.mep_general).toBe('MEP');
    expect(RFI_DISCIPLINE_TO_RISK_DISCIPLINE.interior_design).toBe('INTERIOR_DESIGN');
  });

  it('RISK_SIGNAL_TYPES is the concatenation of every family', () => {
    const families = [
      RFI_SIGNAL_TYPES, ISSUE_SIGNAL_TYPES, SNAG_SIGNAL_TYPES, SUBMITTAL_SIGNAL_TYPES,
      DESIGN_SIGNAL_TYPES, QUALITY_SIGNAL_TYPES, QAQC_SIGNAL_TYPES, CLUSTER_SIGNAL_TYPES,
    ];
    expect(RISK_SIGNAL_TYPES).toEqual(families.flatMap((f) => [...f]));
    expect(new Set(RISK_SIGNAL_TYPES).size).toBe(RISK_SIGNAL_TYPES.length);
    expect(RISK_SIGNAL_TYPES).toContain('RFI_OVERDUE');
    expect(RISK_SIGNAL_TYPES).toContain('LOCATION_EVENT_CONCENTRATION');
  });

  it('labels every driver', () => {
    expect(Object.keys(RISK_DRIVER_LABELS).sort()).toEqual([...RISK_DRIVERS].sort());
    expect(RISK_DRIVER_LABELS.PROGRAMME_DELAY).toBe('Programme / Delay');
    expect(RISK_DRIVER_LABELS.BIM_COORDINATION).toBe('BIM / Coordination');
    for (const l of Object.values(RISK_DRIVER_LABELS)) expect(l.length).toBeGreaterThan(0);
  });
});

describe('risk.types scoring', () => {
  it('default weights sum to 1', () => {
    const sum = Object.values(DEFAULT_RISK_SCORING_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
  });

  it('scoreToRiskLevel uses default thresholds inclusively', () => {
    expect(DEFAULT_RISK_LEVEL_THRESHOLDS).toEqual({ low: 0, moderate: 25, high: 50, critical: 75 });
    expect(scoreToRiskLevel(0)).toBe('LOW');
    expect(scoreToRiskLevel(24.99)).toBe('LOW');
    expect(scoreToRiskLevel(25)).toBe('MODERATE');
    expect(scoreToRiskLevel(49)).toBe('MODERATE');
    expect(scoreToRiskLevel(50)).toBe('HIGH');
    expect(scoreToRiskLevel(74)).toBe('HIGH');
    expect(scoreToRiskLevel(75)).toBe('CRITICAL');
    expect(scoreToRiskLevel(100)).toBe('CRITICAL');
  });

  it('scoreToRiskLevel honours custom thresholds', () => {
    const t = { low: 0, moderate: 10, high: 20, critical: 30 };
    expect(scoreToRiskLevel(9, t)).toBe('LOW');
    expect(scoreToRiskLevel(10, t)).toBe('MODERATE');
    expect(scoreToRiskLevel(20, t)).toBe('HIGH');
    expect(scoreToRiskLevel(30, t)).toBe('CRITICAL');
  });

  it('scoreToMatrixLevel follows the 5x5 table', () => {
    expect(RISK_MATRIX_LEVELS).toEqual(['LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH', 'CRITICAL']);
    const cases: Array<[number, string]> = [
      [1, 'LOW'], [4, 'LOW'], [5, 'MEDIUM'], [9, 'MEDIUM'], [10, 'HIGH'], [14, 'HIGH'],
      [15, 'VERY_HIGH'], [19, 'VERY_HIGH'], [20, 'CRITICAL'], [25, 'CRITICAL'],
    ];
    for (const [score, level] of cases) expect(scoreToMatrixLevel(score)).toBe(level);
    expect(DEFAULT_RISK_MATRIX_THRESHOLDS.critical).toEqual([20, 25]);
  });

  it('scoreToMatrixLevel honours custom thresholds', () => {
    const t = { low: [1, 2], medium: [3, 5], high: [6, 8], veryHigh: [9, 12], critical: [13, 25] } as typeof DEFAULT_RISK_MATRIX_THRESHOLDS;
    expect(scoreToMatrixLevel(2, t)).toBe('LOW');
    expect(scoreToMatrixLevel(3, t)).toBe('MEDIUM');
    expect(scoreToMatrixLevel(12, t)).toBe('VERY_HIGH');
    expect(scoreToMatrixLevel(13, t)).toBe('CRITICAL');
  });
});

describe('risk.types computeConfidenceLevel', () => {
  it('missing critical fields force LOW 30%', () => {
    const r = computeConfidenceLevel({ directRelationshipCount: 10, inferredRelationshipCount: 0, missingCriticalFields: ['dueDate', 'discipline'] });
    expect(r).toEqual({ level: 'LOW', reason: 'Missing: dueDate, discipline', percent: 30 });
  });

  it('no relationships gives LOW 20%', () => {
    expect(computeConfidenceLevel({ directRelationshipCount: 0, inferredRelationshipCount: 0, missingCriticalFields: [] }))
      .toEqual({ level: 'LOW', reason: 'No supporting relationships found.', percent: 20 });
  });

  it('mostly direct relationships give HIGH', () => {
    const r = computeConfidenceLevel({ directRelationshipCount: 3, inferredRelationshipCount: 1, missingCriticalFields: [] });
    expect(r.level).toBe('HIGH');
    expect(r.percent).toBe(75);
    expect(r.reason).toBe('3 direct relationship(s), 1 inferred.');
  });

  it('mixed relationships give MODERATE (boundary 0.6 inclusive)', () => {
    const r = computeConfidenceLevel({ directRelationshipCount: 2, inferredRelationshipCount: 3, missingCriticalFields: [] });
    expect(r.level).toBe('MODERATE');
    expect(r.percent).toBe(40);
  });

  it('mostly inferred relationships give LOW with count reason', () => {
    const r = computeConfidenceLevel({ directRelationshipCount: 1, inferredRelationshipCount: 4, missingCriticalFields: [] });
    expect(r).toEqual({ level: 'LOW', reason: 'Assessment relies mostly on inferred relationships (4 of 5).', percent: 20 });
  });
});
