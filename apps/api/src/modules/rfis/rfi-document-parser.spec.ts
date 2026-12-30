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
