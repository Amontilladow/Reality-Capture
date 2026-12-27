import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateSnagItemDto } from './snagging/dto/update-snag-item.dto';
import { UpdateSubmittalDto } from './submittals/dto/update-submittal.dto';
import { UpdateTransmittalDto } from './transmittals/dto/update-transmittal.dto';
import { UpdateQaInspectionDto } from './qa-inspections/dto/update-qa-inspection.dto';
import { UpdateRfiDto } from './rfis/dto/update-rfi.dto';
import { UpdateIssueDto } from './issues/dto/update-issue.dto';
import { UpdateProjectDto } from './projects/dto/update-project.dto';
import { UpdateApplicationDto } from './workforce/applications/dto/update-application.dto';

// The update DTOs inherit their shared fields from the create DTOs
// (OmitType/PickType). Validated the way the global ValidationPipe does it, so
// an inherited field is both checked and known to the whitelist.
async function errorsFor<T extends object>(cls: new () => T, body: object) {
  const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property).sort();
}

describe('update DTOs derived from their create DTOs', () => {
  it('accept an empty body', async () => {
    const classes: Array<new () => object> = [
      UpdateSnagItemDto, UpdateSubmittalDto, UpdateTransmittalDto, UpdateQaInspectionDto,
      UpdateRfiDto, UpdateIssueDto, UpdateProjectDto, UpdateApplicationDto,
    ];
    for (const cls of classes) {
      expect(await errorsFor(cls, {})).toEqual([]);
    }
  });

  it('keep the update-only rules for the fields they re-declare', async () => {
    expect(await errorsFor(UpdateSnagItemDto, { title: 'a', status: 'fixed' })).toEqual([]);
    expect(await errorsFor(UpdateSubmittalDto, { title: 'a', reviewComments: 'ok' })).toEqual([]);
    expect(await errorsFor(UpdateTransmittalDto, { subject: 'a', recipientName: '', items: '' })).toEqual([]);
    expect(await errorsFor(UpdateQaInspectionDto, { title: 'a', checklist: '' })).toEqual([]);
    expect(await errorsFor(UpdateRfiDto, { subject: 'a', question: 'b', disciplineOther: '' })).toEqual([]);
    expect(await errorsFor(UpdateIssueDto, { title: 'a', elementId: null })).toEqual([]);
    expect(await errorsFor(UpdateProjectDto, { name: 'a' })).toEqual([]);
    expect(await errorsFor(UpdateApplicationDto, { name: '' })).toEqual(['name']);
  });

  it('validate the inherited fields with the create rules', async () => {
    expect(await errorsFor(UpdateSnagItemDto, { priority: 'urgent', assignedTo: 'x' })).toEqual(['assignedTo', 'priority']);
    expect(await errorsFor(UpdateSubmittalDto, { dueDate: 'soon' })).toEqual(['dueDate']);
    expect(await errorsFor(UpdateTransmittalDto, { purpose: 'for_fun' })).toEqual(['purpose']);
    expect(await errorsFor(UpdateQaInspectionDto, { inspectionDate: 'soon' })).toEqual(['inspectionDate']);
    expect(await errorsFor(UpdateRfiDto, { costImpactCurrency: '12345678901' })).toEqual(['costImpactCurrency']);
    expect(await errorsFor(UpdateIssueDto, { buildingId: 'x' })).toEqual(['buildingId']);
    expect(await errorsFor(UpdateProjectDto, { startDate: 'soon' })).toEqual(['startDate']);
    expect(await errorsFor(UpdateApplicationDto, { productivityClassification: 'nope' })).toEqual(['productivityClassification']);
  });

  it('keep the implicit type conversion the global ValidationPipe applies (enableImplicitConversion)', () => {
    const dto = plainToInstance(UpdateRfiDto, { costImpactAmount: '12', timeImpactDays: '3' }, { enableImplicitConversion: true });
    expect(dto.costImpactAmount).toBe(12);
    expect(dto.timeImpactDays).toBe(3);
  });

  it('still refuse create-only fields', async () => {
    expect(await errorsFor(UpdateRfiDto, { origin: 'email' })).toEqual(['origin']);
    expect(await errorsFor(UpdateRfiDto, { initialStatus: 'closed' })).toEqual(['initialStatus']);
    expect(await errorsFor(UpdateIssueDto, { issueType: 'defect' })).toEqual(['issueType']);
    expect(await errorsFor(UpdateApplicationDto, { matchPattern: 'revit.exe' })).toEqual(['matchPattern']);
  });

  // The owner's rule: "RFI must be closed, can never be reopened." An RFI edit
  // can't carry a status at all, whatever the value, with a message that says
  // why (not the whitelist's generic "should not exist").
  it('refuse any status but void in an RFI edit, with a clear message', async () => {
    for (const status of ['open', 'answered', 'closed', 'submitted', 'responded']) {
      expect(await errorsFor(UpdateRfiDto, { status })).toEqual(['status']);
    }
    expect(await errorsFor(UpdateRfiDto, { status: 'void' })).toEqual([]);
    const [error] = await validate(plainToInstance(UpdateRfiDto, { status: 'open' }), { whitelist: true, forbidNonWhitelisted: true });
    expect(Object.values(error.constraints ?? {})).toEqual([expect.stringMatching(/status can't be changed by editing/)]);
    expect(await errorsFor(UpdateRfiDto, { subject: 'a', priority: 'high' })).toEqual([]);
  });
});
