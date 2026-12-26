import { RealityService } from './reality.service';
import type { SaveRegistrationDto } from './dto/reality.dto';

function setup() {
  const inserted: unknown[][] = [];
  const sql = Object.assign(
    jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      if (text.includes('INSERT INTO plan_registrations')) inserted.push(values);
      return Promise.resolve(text.includes('root_model_id') ? [{ rootId: 'root' }] : [{}]);
    }),
    { json: (v: unknown) => v },
  );
  const db = { withTenant: (_c: string, fn: (s: typeof sql) => unknown) => fn(sql) };
  return { service: new RealityService(db as never), inserted };
}

// Two points clicked at different heights on the walls.
const dto = {
  modelId: 'm', drawingId: 'd', pageNumber: 1, pageAspect: 1, cameraHeightM: 1.6,
  points: [
    { planX: 0, planY: 0, model: { x: 0, y: -2.9, z: 0 } },
    { planX: 1, planY: 0, model: { x: 10, y: -1.1, z: 0 } },
  ],
} as SaveRegistrationDto;
// floor_y is followed by the camera height in the inserted values.
const floorY = (values: unknown[]) => values[values.indexOf(1.6) - 1];

describe('saveRegistration floor height', () => {
  it('stores the storey floor sent by the client, not the height of the clicks', async () => {
    const t = setup();
    await t.service.saveRegistration('c', 'p', 'u', { ...dto, floorY: -3.2 });
    expect(floorY(t.inserted[0])).toBe(-3.2);
  });

  it('keeps the previous behaviour for a client that sends no floor height', async () => {
    const t = setup();
    await t.service.saveRegistration('c', 'p', 'u', dto);
    expect(floorY(t.inserted[0])).toBeCloseTo(-2);
  });
});
