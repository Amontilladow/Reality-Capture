import { BadRequestException } from '@nestjs/common';
import { parseListQuery } from './list-query.decorator';

describe('parseListQuery', () => {
  it('turns page and perPage into numbers and leaves other parameters as sent', () => {
    expect(parseListQuery({ page: '2', perPage: '50', status: 'open', search: 'duct' })).toEqual({
      page: 2, perPage: 50, status: 'open', search: 'duct',
    });
  });

  it('drops empty or missing page values so services use their defaults', () => {
    expect(parseListQuery({ page: '', status: 'open' })).toEqual({ status: 'open' });
    expect(parseListQuery(undefined)).toEqual({});
  });

  it('refuses a page that is not a whole number of 1 or more', () => {
    for (const page of ['abc', '0', '-3', '1.5']) {
      expect(() => parseListQuery({ page })).toThrow(BadRequestException);
    }
  });

  it('turns the named flags into real booleans', () => {
    expect(parseListQuery({ overdue: 'true', myIssues: 'false', openOnly: '1' }, ['overdue', 'myIssues', 'openOnly'])).toEqual({
      overdue: true, myIssues: false, openOnly: true,
    });
  });

  it('leaves flags it was not told about as text, and refuses a flag that is not true or false', () => {
    expect(parseListQuery({ archived: 'true' })).toEqual({ archived: 'true' });
    expect(() => parseListQuery({ overdue: 'yes' }, ['overdue'])).toThrow(BadRequestException);
  });

  it('never rejects a parameter it does not know', () => {
    expect(parseListQuery({ page: '1', _: '1700000000', unknownFilter: 'x' })).toEqual({ page: 1, _: '1700000000', unknownFilter: 'x' });
  });
});
