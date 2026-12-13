import { describe, expect, it } from 'vitest';
import { FakeLlm, toolReply } from './fake-llm';
import {
  AccountLlmRouter,
  accountTypeFor,
  createLlmClientFromEnv,
  createLlmRouterFromEnv,
  LlmUnavailableError,
  readLlmEndpointsFromEnv,
  ResilientLlmClient,
  type LlmEndpointConfig,
} from './llm';

const req = { messages: [{ role: 'user' as const, content: 'oi' }] };
const ok = toolReply({ name: 'responder_cliente', arguments: { text: 'Oi!' } });

describe('ResilientLlmClient', () => {
  it('switches to the fallback when the primary fails (after its retry)', async () => {
    const primary = new FakeLlm([], { fallback: new Error('503') });
    const fallback = new FakeLlm([], { fallback: ok, model: 'reserva' });
    const errors: number[] = [];
    const client = new ResilientLlmClient([primary, fallback], {
      retries: 1,
      onError: (e) => errors.push(e.endpoint),
    });
    const res = await client.complete(req);
    expect(res.model).toBe('reserva');
    expect(primary.requests).toHaveLength(2);
    expect(errors).toEqual([0, 0]);
  });

  it('retries the primary once before giving up on it', async () => {
    const primary = new FakeLlm([{ when: () => true, reply: new Error('flaky'), times: 1 }], {
      fallback: ok,
      model: 'principal',
    });
    const fallback = new FakeLlm([], { fallback: ok, model: 'reserva' });
    const res = await new ResilientLlmClient([primary, fallback], { retries: 1 }).complete(req);
    expect(res.model).toBe('principal');
    expect(fallback.requests).toHaveLength(0);
  });

  it('times out a slow primary and uses the fallback', async () => {
    const slow = new FakeLlm([], { fallback: ok, delayMs: 1_000, model: 'lento' });
    const fast = new FakeLlm([], { fallback: ok, model: 'reserva' });
    const started = Date.now();
    const res = await new ResilientLlmClient([slow, fast], { timeoutMs: 30, retries: 0 }).complete(
      req,
    );
    expect(res.model).toBe('reserva');
    expect(Date.now() - started).toBeLessThan(500);
    expect(slow.requests[0]?.signal?.aborted).toBe(true);
  });

  it('throws LlmUnavailableError when every endpoint fails', async () => {
    const down = new FakeLlm([], { fallback: new Error('down') });
    await expect(
      new ResilientLlmClient([down, down], { retries: 0 }).complete(req),
    ).rejects.toBeInstanceOf(LlmUnavailableError);
  });
});

describe('createLlmClientFromEnv', () => {
  it('returns null without primary config', () => {
    expect(createLlmClientFromEnv({})).toBeNull();
  });
  it('builds a client when the primary is configured', () => {
    expect(
      createLlmClientFromEnv({
        LLM_PRIMARY_BASE_URL: 'https://x.test/v1',
        LLM_PRIMARY_API_KEY: 'k',
        LLM_PRIMARY_MODEL: 'm',
      }),
    ).not.toBeNull();
  });
});

describe('accountTypeFor', () => {
  it('classifies health professions as health and others as default', () => {
    expect(accountTypeFor(['psicologo'])).toBe('health');
    expect(accountTypeFor(['dentista'])).toBe('health');
    expect(accountTypeFor(['fisioterapeuta'])).toBe('health');
    expect(accountTypeFor(['barbeiro', 'fisioterapeuta'])).toBe('health');
    expect(accountTypeFor(['barbeiro'])).toBe('default');
    expect(accountTypeFor(['manicure', 'esteticista'])).toBe('default');
    expect(accountTypeFor([])).toBe('default');
  });
});

describe('readLlmEndpointsFromEnv', () => {
  it('reads separate primary and fallback endpoints for default and health accounts', () => {
    const env = {
      LLM_PRIMARY_BASE_URL: 'https://default.test/v1',
      LLM_PRIMARY_API_KEY: 'key-default',
      LLM_PRIMARY_MODEL: 'default-primary',
      LLM_FALLBACK_BASE_URL: 'https://default-fb.test/v1',
      LLM_FALLBACK_API_KEY: 'key-default-fb',
      LLM_FALLBACK_MODEL: 'default-fallback',
      LLM_HEALTH_PRIMARY_BASE_URL: 'https://health.test/v1',
      LLM_HEALTH_PRIMARY_API_KEY: 'key-health',
      LLM_HEALTH_PRIMARY_MODEL: 'health-primary',
      LLM_HEALTH_FALLBACK_BASE_URL: 'https://health-fb.test/v1',
      LLM_HEALTH_FALLBACK_API_KEY: 'key-health-fb',
      LLM_HEALTH_FALLBACK_MODEL: 'health-fallback',
    };
    expect(readLlmEndpointsFromEnv(env, 'default')).toEqual([
      { baseURL: 'https://default.test/v1', apiKey: 'key-default', model: 'default-primary' },
      {
        baseURL: 'https://default-fb.test/v1',
        apiKey: 'key-default-fb',
        model: 'default-fallback',
      },
    ]);
    expect(readLlmEndpointsFromEnv(env, 'health')).toEqual([
      { baseURL: 'https://health.test/v1', apiKey: 'key-health', model: 'health-primary' },
      { baseURL: 'https://health-fb.test/v1', apiKey: 'key-health-fb', model: 'health-fallback' },
    ]);
  });

  it('inherits gateway baseURL and apiKey when only LLM_HEALTH_*_MODEL is set (shared gateway)', () => {
    const env = {
      LLM_PRIMARY_BASE_URL: 'https://gateway.test/v1',
      LLM_PRIMARY_API_KEY: 'key-gw',
      LLM_PRIMARY_MODEL: 'model-default',
      LLM_HEALTH_PRIMARY_MODEL: 'model-health-primary',
      LLM_HEALTH_FALLBACK_MODEL: 'model-health-fallback',
    };
    expect(readLlmEndpointsFromEnv(env, 'health')).toEqual([
      { baseURL: 'https://gateway.test/v1', apiKey: 'key-gw', model: 'model-health-primary' },
      { baseURL: 'https://gateway.test/v1', apiKey: 'key-gw', model: 'model-health-fallback' },
    ]);
  });

  it('never leaks LLM_PRIMARY_API_KEY when LLM_HEALTH_PRIMARY_BASE_URL points to another host', () => {
    const env = {
      LLM_PRIMARY_BASE_URL: 'https://default.test/v1',
      LLM_PRIMARY_API_KEY: 'key-default',
      LLM_PRIMARY_MODEL: 'model-default',
      LLM_HEALTH_PRIMARY_BASE_URL: 'https://other-provider.test/v1',
      LLM_HEALTH_PRIMARY_MODEL: 'model-health',
    };
    expect(readLlmEndpointsFromEnv(env, 'health')).toEqual([]);
  });

  it('never falls back to LLM_FALLBACK_* when health has its own primary without a health fallback', () => {
    const env = {
      LLM_PRIMARY_BASE_URL: 'https://default.test/v1',
      LLM_PRIMARY_API_KEY: 'key-default',
      LLM_PRIMARY_MODEL: 'model-default',
      LLM_FALLBACK_BASE_URL: 'https://cn-fallback.test/v1',
      LLM_FALLBACK_API_KEY: 'key-cn',
      LLM_FALLBACK_MODEL: 'model-cn',
      LLM_HEALTH_PRIMARY_BASE_URL: 'https://us-health.test/v1',
      LLM_HEALTH_PRIMARY_API_KEY: 'key-us',
      LLM_HEALTH_PRIMARY_MODEL: 'model-us',
    };
    expect(readLlmEndpointsFromEnv(env, 'health')).toEqual([
      { baseURL: 'https://us-health.test/v1', apiKey: 'key-us', model: 'model-us' },
    ]);
  });
});

describe('createLlmRouterFromEnv & AccountLlmRouter', () => {
  it('routes beauty accounts to default and health accounts to health, preserving primary + fallback', async () => {
    const seen: LlmEndpointConfig[] = [];
    const env = {
      LLM_PRIMARY_BASE_URL: 'https://default.test/v1',
      LLM_PRIMARY_API_KEY: 'k1',
      LLM_PRIMARY_MODEL: 'default-primary',
      LLM_FALLBACK_BASE_URL: 'https://default-fb.test/v1',
      LLM_FALLBACK_API_KEY: 'k2',
      LLM_FALLBACK_MODEL: 'default-fallback',
      LLM_HEALTH_PRIMARY_BASE_URL: 'https://health.test/v1',
      LLM_HEALTH_PRIMARY_API_KEY: 'k3',
      LLM_HEALTH_PRIMARY_MODEL: 'health-primary',
      LLM_HEALTH_FALLBACK_BASE_URL: 'https://health-fb.test/v1',
      LLM_HEALTH_FALLBACK_API_KEY: 'k4',
      LLM_HEALTH_FALLBACK_MODEL: 'health-fallback',
    };

    const router = createLlmRouterFromEnv(env, {
      retries: 0,
      createClient: (cfg) => {
        seen.push(cfg);
        if (cfg.model === 'health-primary') {
          return new FakeLlm([], { fallback: new Error('503'), model: cfg.model });
        }
        return new FakeLlm([], { fallback: ok, model: cfg.model });
      },
    });

    expect(router.hasDedicatedHealth).toBe(true);
    expect(seen.map((c) => c.model)).toEqual([
      'default-primary',
      'default-fallback',
      'health-primary',
      'health-fallback',
    ]);

    const beautyRes = await router.forProfessions(['barbeiro'])!.complete(req);
    expect(beautyRes.model).toBe('default-primary');

    // Health primary fails -> switches to health fallback, never default fallback.
    const healthRes = await router.forProfessions(['psicologo'])!.complete(req);
    expect(healthRes.model).toBe('health-fallback');
  });

  it('falls back to default client for health accounts when LLM_HEALTH_* is unset', async () => {
    const defaultClient = new FakeLlm([], { fallback: ok, model: 'shared-default' });
    const router = new AccountLlmRouter({ default: defaultClient });

    expect(router.hasDedicatedHealth).toBe(false);
    expect(router.forProfessions(['dentista'])).toBe(defaultClient);
    expect(router.forProfessions(['manicure'])).toBe(defaultClient);
    const res = await router.forAccount('health')!.complete(req);
    expect(res.model).toBe('shared-default');
  });

  it('returns null when neither default nor health is configured', () => {
    const router = createLlmRouterFromEnv({});
    expect(router.hasDedicatedHealth).toBe(false);
    expect(router.forAccount('default')).toBeNull();
    expect(router.forAccount('health')).toBeNull();
  });
});
