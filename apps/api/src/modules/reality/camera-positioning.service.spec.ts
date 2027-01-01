import { RealityService } from './reality.service';

function setup(rows: Record<string, unknown[]> = {}) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const sql = Object.assign(
    jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      const hit = Object.keys(rows).find((k) => text.includes(k));
      return Promise.resolve(hit ? rows[hit] : [{ rootId: 'root', id: 'new' }]);
    }),
    { json: (v: unknown) => v },
  );
  const db = { withTenant: (_c: string, fn: (s: typeof sql) => unknown) => fn(sql) };
  return { service: new RealityService(db as never), calls };
}
const wrote = (calls: Array<{ text: string; values: unknown[] }>) => calls.filter((c) => /^\s*(INSERT|UPDATE)/.test(c.text));

describe('camera positioning', () => {
  it('refuses a camera point that is not in the project', async () => {
    const t = setup({ 'FROM locations': [] });
    await expect(t.service.savePlacement('c', 'p', 'l', { cameraHeightM: 1.5 })).rejects.toThrow('Camera location not found.');
    expect(wrote(t.calls)).toHaveLength(0);
  });

  it('holds a model position against the first upload of the model', async () => {
    const t = setup();
    await t.service.savePlacement('c', 'p', 'l', { modelPoint: { modelId: 'v3', x: 1, y: 2, z: 3 } });
    expect(wrote(t.calls)[0].values).toContain('root');
    expect(wrote(t.calls)[0].values).not.toContain('v3');
  });

  it('will not create a camera point on a floor of another project', async () => {
    const t = setup({ 'FROM levels': [] });
    await expect(t.service.createCameraPoint('c', 'p', { levelId: 'lv', name: 'A', modelPoint: { modelId: 'm', x: 0, y: 0, z: 0 } }))
      .rejects.toThrow('Floor not found.');
    expect(wrote(t.calls)).toHaveLength(0);
  });

  it('sets a direction only on a 360° photo, kept within half a turn', async () => {
    const flat = setup({ 'SELECT capture_type': [{ captureType: 'video' }] });
    await expect(flat.service.savePlanHeading('c', 'p', 'x', 10)).rejects.toThrow('Only a 360° photo');
    const pano = setup({ 'SELECT capture_type': [{ captureType: 'photo_360' }] });
    await expect(pano.service.savePlanHeading('c', 'p', 'x', 270)).resolves.toEqual({ captureId: 'x', planHeadingDeg: -90 });
  });

  it('computes survey control itself and refuses points that are not in metres', async () => {
    const t = setup();
    const points = [
      { easting: 0, northing: 0, model: { x: 0, y: 0, z: 0 } },
      { easting: 10, northing: 0, model: { x: 10000, y: 0, z: 0 } },
    ];
    await expect(t.service.saveSurveyControl('c', 'p', 'u', { modelId: 'm', points })).rejects.toThrow(/metres/);
    expect(wrote(t.calls)).toHaveLength(0);
  });
});
