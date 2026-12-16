import { CATEGORY_ACTION_KEY } from '../../common/decorators/require-category-action.decorator';
import { CapturesController } from './captures.controller';

// People who may raise an issue must be able to attach its evidence photos; the old grant still works too, and
// changing or deleting a capture stays on manage_project_records.
describe('Capture upload gate', () => {
  const spec = (name: keyof CapturesController) => Reflect.getMetadata(CATEGORY_ACTION_KEY, CapturesController.prototype[name]);

  it.each(['getUploadUrl', 'register'] as const)('%s accepts issue raisers or the old grant', (name) => {
    expect(spec(name)).toEqual({ module: 'issues_snags', action: 'create', fallbackPermissions: ['manage_project_records'] });
  });

  it('update stays off the category rule', () => {
    expect(spec('update')).toBeUndefined();
  });
});
