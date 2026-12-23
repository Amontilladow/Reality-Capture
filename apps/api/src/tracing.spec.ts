import type { IncomingMessage } from 'http';

// The OpenTelemetry packages patch modules as they load; mock them so the
// test checks only how startTracing() configures and starts the SDK.
const mockStart = jest.fn();
const mockShutdown = jest.fn(async () => undefined);
const mockNodeSDK = jest.fn((_opts: Record<string, unknown>) => ({ start: mockStart, shutdown: mockShutdown }));
const mockAutoInstrumentations = jest.fn((cfg: Record<string, unknown>) => ({ cfg }));
const mockExporter = jest.fn();
jest.mock('@opentelemetry/sdk-node', () => ({ NodeSDK: mockNodeSDK }));
jest.mock('@opentelemetry/auto-instrumentations-node', () => ({ getNodeAutoInstrumentations: mockAutoInstrumentations }));
jest.mock('@opentelemetry/exporter-trace-otlp-http', () => ({ OTLPTraceExporter: mockExporter }));

type HttpCfg = { ignoreIncomingRequestHook: (r: IncomingMessage) => boolean };

describe('startTracing', () => {
  const savedEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  let startTracing: (env?: NodeJS.ProcessEnv) => unknown;
  let sigtermBefore: NodeJS.SignalsListener[];

  beforeAll(() => {
    // Importing runs startTracing(process.env) once; keep that a no-op here.
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    // eslint-disable-next-line @typescript-eslint/no-var-requires -- import after the env is cleared
    ({ startTracing } = require('./tracing') as typeof import('./tracing'));
  });
  afterAll(() => {
    if (savedEndpoint !== undefined) process.env.OTEL_EXPORTER_OTLP_ENDPOINT = savedEndpoint;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    sigtermBefore = process.listeners('SIGTERM');
  });
  afterEach(() => {
    // Drop the shutdown hook each started SDK registers.
    for (const l of process.listeners('SIGTERM')) if (!sigtermBefore.includes(l)) process.removeListener('SIGTERM', l);
  });

  it('is off (no SDK, nothing patched) without an OTLP endpoint, including at import time', () => {
    expect(startTracing({})).toBeNull();
    expect(mockNodeSDK).not.toHaveBeenCalled();
    expect(mockAutoInstrumentations).not.toHaveBeenCalled();
  });

  it('starts the SDK with the default service name, skips fs spans, ignores health checks and flushes on SIGTERM', async () => {
    const sdk = startTracing({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example' });
    expect(sdk).not.toBeNull();
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(mockExporter).toHaveBeenCalledTimes(1);
    expect(mockNodeSDK.mock.calls[0][0].serviceName).toBe('engineeringos-api');

    const cfg = mockAutoInstrumentations.mock.calls[0][0];
    expect(cfg['@opentelemetry/instrumentation-fs']).toEqual({ enabled: false });
    const ignore = (cfg['@opentelemetry/instrumentation-http'] as HttpCfg).ignoreIncomingRequestHook;
    expect(ignore({ url: '/api/v1/health/ready' } as IncomingMessage)).toBe(true);
    expect(ignore({ url: '/api/v1/projects' } as IncomingMessage)).toBe(false);
    expect(ignore({} as IncomingMessage)).toBe(false);

    const added = process.listeners('SIGTERM').filter((l) => !sigtermBefore.includes(l));
    expect(added).toHaveLength(1);
    (added[0] as () => void)();
    await Promise.resolve();
    expect(mockShutdown).toHaveBeenCalledTimes(1);
  });

  it('honours OTEL_SERVICE_NAME', () => {
    startTracing({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example', OTEL_SERVICE_NAME: 'api-staging' });
    expect(mockNodeSDK.mock.calls[0][0].serviceName).toBe('api-staging');
  });
});
