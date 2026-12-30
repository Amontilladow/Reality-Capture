import { parseRfiDocument, parseRfiReply } from './rfi-document-parser';

const FORM = [
  'REQUEST FOR INFORMATION',
  'RFI No:\tACX-RFI-0142\tDate:\t02/01/2027',
  'Subject:\tSlab edge detail at Level 3',
  'Discipline: Structural',
  'Response required by: 12-Jan-2027',
  'Description of Query:',
  'Drawing S-301 and A-210 show different slab edge levels.',
  'Please confirm which one governs.',
  "Consultant's Response:",
  'Follow S-301.',
  'Signature: ____',
].join('\n');

describe('parseRfiDocument', () => {
  it('reads an RFI form', () => {
    expect(parseRfiDocument(FORM)).toEqual({
      reference: 'ACX-RFI-0142',
      subject: 'Slab edge detail at Level 3',
      discipline: 'structural',
      dueDate: '2027-01-12',
      question: 'Drawing S-301 and A-210 show different slab edge levels.\nPlease confirm which one governs.',
      answer: 'Follow S-301.',
    });
  });

  it('leaves what it cannot find empty rather than guessing', () => {
    expect(parseRfiDocument('Minutes of meeting\nDescription of works completed so far.')).toEqual({
      reference: undefined, subject: undefined, discipline: undefined, dueDate: undefined, question: undefined, answer: undefined,
    });
    expect(parseRfiDocument('Due date: 31/02/2027').dueDate).toBeUndefined();
  });

  it('takes a plain reply letter whole', () => {
    expect(parseRfiReply('Dear Sir,\nFollow S-301.')).toBe('Dear Sir,\nFollow S-301.');
  });
});

describe('the client RFI form with a consultant reply sheet', () => {
  const text = [
    'PMC | EllisDon RFINo. | P0059-K00555-M4C-RFI-EL-000001',
    'Discipline [ 11 Arch 1 Civil/Struct | Elec 11Mech 11 Landscape 11 Interior Design 1 | Others',
    'REQUEST FOR INFORMATON TITLE: Trench location & Size of Main Electrical intake room',
    'QUERY: Attachments:',
    'With reference to the drawings listed below: 2 Specification',
    'Kindly review and confirm which drawings are to be followed.',
    'CONTRACTOR PROPOSAL (if any):',
    'RESPONSE BY CONSULTANT RESIDENT ENGINEER/ PMC: STATUS',
    'Refer to the response provided below.',
    'AECOM Response:',
    'Structural Comments :',
    'There is no objection to the proposed location.',
    'Richi',
  ].join('\n');

  it('reads number, title, question, discipline and the reply sheet', () => {
    expect(parseRfiDocument(text)).toMatchObject({
      reference: 'P0059-K00555-M4C-RFI-EL-000001',
      subject: 'Trench location & Size of Main Electrical intake room',
      question: 'With reference to the drawings listed below:\nKindly review and confirm which drawings are to be followed.',
      discipline: 'electrical',
      answer: 'Structural Comments :\nThere is no objection to the proposed location.',
    });
  });
});

// The client's form as read from a real PDF (31 Dec 2026): the question has no heading, and the consultant's
// reply was typed on top of page 2, so it follows the printed text.
it('reads a question with no heading and a reply sheet typed over the form', () => {
  const fields = parseRfiDocument([
    'RFI No. M4C-RFI-CW-00013',
    'REQUEST FOR INFORMATON TITLE: Concrete Infill at Lifts Pit',
    'SPECIFICATION /DRAWING REFERENCE: AS PER ATTACHED',
    'With reference to the attached detail, we propose filling the voids on',
    'both sides of the lift pit.',
    'Attachments:',
    '□ Drawings',
    'RESPONSE BY CONSULTANT RESIDENT ENGINEER/ PMC: STATUS',
    'AECOM Response:',
    'The proposal is accepted, subject to:',
    '1- Cast the infill monolithically with',
    'the lift pit walls.',
    '2- No time or cost impact.',
    'Refer to the response provided below. Mahmoud Dghaym 8-12-2026',
  ].join('\n'));
  expect(fields).toMatchObject({
    reference: 'M4C-RFI-CW-00013',
    subject: 'Concrete Infill at Lifts Pit',
    discipline: 'civil',
    question: 'With reference to the attached detail, we propose filling the voids on both sides of the lift pit.',
    answer: 'The proposal is accepted, subject to:\n1- Cast the infill monolithically with the lift pit walls.\n2- No time or cost impact.',
  });
});
