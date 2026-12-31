import { projectUnitLabels } from './ifc-value.util';

describe('projectUnitLabels', () => {
  const si = (UnitType: string, Name: string, Prefix?: string) => ({ UnitType: { value: UnitType }, Name: { value: Name }, Prefix: Prefix ? { value: Prefix } : null });
  it('labels SI units with their prefix and leaves unknown ones out', () => {
    expect(projectUnitLabels([si('LENGTHUNIT', 'METRE', 'MILLI'), si('VOLUMEUNIT', 'CUBIC_METRE'), si('MASSUNIT', 'GRAM', 'KILO'), si('AREAUNIT', 'ODD')]))
      .toEqual({ count: 'nr', length: 'mm', volume: 'm3', weight: 'kg' });
  });
});
