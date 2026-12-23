import { BadRequestException, HttpException, NotFoundException, ValidationPipe, type ArgumentsHost } from '@nestjs/common';
import { IsEmail, IsNotEmpty } from 'class-validator';
import { GlobalExceptionFilter } from './global-exception.filter';

class SignupDto {
  @IsEmail() email!: string;
  @IsNotEmpty() name!: string;
}

function run(exception: unknown) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const host = {
    switchToHttp: () => ({
      getResponse: () => res,
      getRequest: () => ({ headers: { 'x-request-id': 'req-1' }, method: 'POST', url: '/x' }),
    }),
  } as unknown as ArgumentsHost;
  new GlobalExceptionFilter().catch(exception, host);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
}

describe('GlobalExceptionFilter', () => {
  it('joins ValidationPipe constraint messages into the documented string message', async () => {
    const pipe = new ValidationPipe();
    const err = await pipe
      .transform({ email: 'not-an-email', name: '' }, { type: 'body', metatype: SignupDto })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);

    const { status, body } = run(err);
    expect(status).toBe(400);
    expect(body.error.code).toBe('BAD_REQUEST');
    expect(typeof body.error.message).toBe('string');
    expect(body.error.message).toBe('email must be an email; name should not be empty');
  });

  it('passes a plain string message and custom code through unchanged', () => {
    const { status, body } = run(new NotFoundException({ code: 'ISSUE_NOT_FOUND', message: 'Issue not found.' }));
    expect(status).toBe(404);
    expect(body).toEqual({ data: null, error: { code: 'ISSUE_NOT_FOUND', message: 'Issue not found.', requestId: 'req-1' } });
  });

  it('shows the text of a client error created with a plain string', () => {
    const { status, body } = run(new HttpException('The file is too large to convert.', 413));
    expect(status).toBe(413);
    expect(body.error).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', message: 'The file is too large to convert.' });
  });

  it('never shows the text of a server error created with a plain string', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { status, body } = run(new HttpException('internal detail', 502));
    expect(status).toBe(502);
    expect(body.error.message).toBe('An unexpected error occurred.');
  });

  it('hides non-HTTP errors behind a generic 500 message', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { status, body } = run(new Error('db password leaked in message'));
    expect(status).toBe(500);
    expect(body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' });
  });
});
