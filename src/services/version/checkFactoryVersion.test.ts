import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkFactoryVersion, factoryWriteError } from './checkFactoryVersion';
import { getFactoryMismatch, setFactoryMismatch } from './versionStatus';

vi.mock('tods-competition-factory', () => ({ version: () => '7.10.2' }));
vi.mock('config/serverConfig', () => ({ serverConfig: { get: () => ({ socketPath: 'https://srv' }) } }));
vi.mock('config/debugConfig', () => ({ debugConfig: { get: () => ({ socketLog: false }) } }));

const fetch = vi.fn();
function server(version: unknown) {
  fetch.mockResolvedValue({ ok: true, json: async () => ({ version }) });
  return checkFactoryVersion();
}

describe('factory compatibility', () => {
  beforeEach(() => {
    setFactoryMismatch();
    vi.stubGlobal('fetch', fetch);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['7.10.1', 'patch'],
    ['7.10.20', 'patch'],
    ['7.9.2', 'minor'],
    ['7.11.1', 'minor'],
    ['6.99.9', 'major'],
    ['8.0.0', 'major'],
  ])('classifies server %s as a %s difference', async (version, level) => {
    await server(version);
    expect(getFactoryMismatch()).toEqual({ client: '7.10.2', server: version, level });
    expect(!!factoryWriteError()).toBe(level === 'major');
  });

  it('keeps the last confirmed mismatch through failed checks and lifts the block on recovery', async () => {
    await server('8.1.0');
    fetch.mockRejectedValueOnce(new Error('offline'));
    await checkFactoryVersion();
    await server('invalid');
    expect(factoryWriteError()?.code).toBe('FACTORY_MAJOR_MISMATCH');
    await server('7.10.2');
    expect(getFactoryMismatch()).toBeUndefined();
    expect(factoryWriteError()).toBeUndefined();
  });
});
