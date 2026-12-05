import { parseIcsEvents } from './ical';

const wrap = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}\r\nEND:VCALENDAR\r\n`;

describe('parseIcsEvents', () => {
  it('parses a UTC timed event with escaped text and folded lines', () => {
    const [e] = parseIcsEvents(
      wrap('BEGIN:VEVENT\r\nUID:a1\r\nDTSTART:20261205T060000Z\r\nDTEND:20261205T070000Z\r\nSUMMARY:Design review\\, with Maya\r\nLOCATION:Room \r\n 4\\nFloor 2\r\nURL:https://meet.example.com/x\r\nEND:VEVENT'),
    );
    expect(e).toEqual({
      id: 'a1#2026-12-05T06:00:00Z', title: 'Design review, with Maya', allDay: false,
      start: '2026-12-05T06:00:00Z', end: '2026-12-05T07:00:00Z',
      url: 'https://meet.example.com/x', location: 'Room 4\nFloor 2',
    });
  });

  it('parses an all-day event and gives a missing DTEND one day', () => {
    const [e] = parseIcsEvents(wrap('BEGIN:VEVENT\r\nUID:d1\r\nDTSTART;VALUE=DATE:20261208\r\nSUMMARY:Holiday\r\nEND:VEVENT'));
    expect(e.allDay).toBe(true);
    expect(e.start).toBe('2026-12-08');
    expect(e.end).toBe('2026-12-09');
  });

  it('converts a TZID time to UTC (Asia/Dubai is UTC+4)', () => {
    const [e] = parseIcsEvents(wrap('BEGIN:VEVENT\r\nUID:t1\r\nDTSTART;TZID=Asia/Dubai:20261205T100000\r\nDTEND;TZID=Asia/Dubai:20261205T110000\r\nSUMMARY:Standup\r\nEND:VEVENT'));
    expect(e.start).toBe('2026-12-05T06:00:00Z');
    expect(e.end).toBe('2026-12-05T07:00:00Z');
  });

  it('computes the end from DURATION', () => {
    const [e] = parseIcsEvents(wrap('BEGIN:VEVENT\r\nUID:u1\r\nDTSTART:20261205T060000Z\r\nDURATION:PT1H30M\r\nSUMMARY:Call\r\nEND:VEVENT'));
    expect(e.end).toBe('2026-12-05T07:30:00Z');
  });

  it('drops cancelled events and keeps expanded recurrence instances distinct', () => {
    const out = parseIcsEvents(
      wrap(
        'BEGIN:VEVENT\r\nUID:c1\r\nDTSTART:20261205T060000Z\r\nSTATUS:CANCELLED\r\nSUMMARY:Gone\r\nEND:VEVENT\r\n' +
          'BEGIN:VEVENT\r\nUID:r1\r\nRECURRENCE-ID:20261205T060000Z\r\nDTSTART:20261205T060000Z\r\nSUMMARY:Daily\r\nEND:VEVENT\r\n' +
          'BEGIN:VEVENT\r\nUID:r1\r\nRECURRENCE-ID:20261206T060000Z\r\nDTSTART:20261206T060000Z\r\nSUMMARY:Daily\r\nEND:VEVENT',
      ),
    );
    expect(out.map((e) => e.id)).toEqual(['r1#20261205T060000Z', 'r1#20261206T060000Z']);
  });

  it('uses a placeholder title and ignores events without a start', () => {
    const out = parseIcsEvents(wrap('BEGIN:VEVENT\r\nUID:n1\r\nDTSTART:20261205T060000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:n2\r\nSUMMARY:No start\r\nEND:VEVENT'));
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe('(No title)');
  });
});
