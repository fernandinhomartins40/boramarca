import OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionFunctionTool,
} from 'openai/resources/chat/completions';
import { HEALTH_PROFESSIONS, type Profession } from '@boramarca/shared';

export type AccountType = 'default' | 'health';

/** Classifies a professional's account for model routing (`HEALTH_PROFESSIONS` → `'health'`). */
export function accountTypeFor(professions: readonly Profession[]): AccountType {
  return professions.some((p) => HEALTH_PROFESSIONS.includes(p)) ? 'health' : 'default';
}

export type LlmMessage = ChatCompletionMessageParam;
export type LlmTool = ChatCompletionFunctionTool;

export interface LlmRequest {
  messages: LlmMessage[];
  tools?: LlmTool[];
  /** `required` forces at least one tool call. */
  toolChoice?: 'auto' | 'required';
  temperature?: number;
  signal?: AbortSignal;
}

export interface LlmToolCall {
  name: string;
  /** Raw JSON string, exactly as the model produced it. */
  arguments: string;
}

export interface LlmResponse {
  content: string | null;
  toolCalls: LlmToolCall[];
  /** Model that answered (useful in logs to see when the fallback kicked in). */
  model: string;
}

/** Everything in packages/ia talks to the model through this; inject a FakeLlm in tests. */
export interface LlmClient {
  complete(req: LlmRequest): Promise<LlmResponse>;
}

export interface LlmEndpointConfig {
  baseURL: string;
  apiKey: string;
  model: string;
}

/** One OpenAI-compatible endpoint (DeepSeek, Qwen/DashScope, OpenAI, OpenRouter...). */
export class OpenAiCompatibleClient implements LlmClient {
  private readonly client: OpenAI;

  constructor(private readonly config: LlmEndpointConfig) {
    // Retries and timeouts are handled by ResilientLlmClient, so the SDK must not retry on its own.
    this.client = new OpenAI({ baseURL: config.baseURL, apiKey: config.apiKey, maxRetries: 0 });
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const res = await this.client.chat.completions.create(
      {
        model: this.config.model,
        messages: req.messages,
        temperature: req.temperature ?? 0.2,
        ...(req.tools?.length ? { tools: req.tools, tool_choice: req.toolChoice ?? 'auto' } : {}),
      },
      { signal: req.signal },
    );
    const msg = res.choices[0]?.message;
    return {
      content: msg?.content ?? null,
      toolCalls: (msg?.tool_calls ?? []).flatMap((c) =>
        c.type === 'function' ? [{ name: c.function.name, arguments: c.function.arguments }] : [],
      ),
      model: res.model || this.config.model,
    };
  }
}

export interface ResilienceOptions {
  /** Per attempt. */
  timeoutMs?: number;
  /** Extra attempts on the same endpoint before moving to the next one. */
  retries?: number;
  onError?: (info: { endpoint: number; attempt: number; error: unknown }) => void;
}

export class LlmUnavailableError extends Error {
  constructor(readonly causes: unknown[]) {
    super(`Nenhum modelo respondeu (${causes.length} tentativas).`);
    this.name = 'LlmUnavailableError';
  }
}

/** Timeout + retry on each endpoint, then automatic switch to the next (primary → fallback). */
export class ResilientLlmClient implements LlmClient {
  private readonly timeoutMs: number;
  private readonly retries: number;

  constructor(
    private readonly endpoints: LlmClient[],
    private readonly opts: ResilienceOptions = {},
  ) {
    if (endpoints.length === 0) throw new Error('ResilientLlmClient needs at least one endpoint');
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.retries = opts.retries ?? 1;
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const causes: unknown[] = [];
    for (const [endpoint, client] of this.endpoints.entries()) {
      for (let attempt = 0; attempt <= this.retries; attempt++) {
        try {
          return await withTimeout(this.timeoutMs, (signal) => client.complete({ ...req, signal }));
        } catch (error) {
          causes.push(error);
          this.opts.onError?.({ endpoint, attempt, error });
        }
      }
    }
    throw new LlmUnavailableError(causes);
  }
}

async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new Error(`LLM timeout após ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([run(ctrl.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type Env = Record<string, string | undefined>;

const envVal = (env: Env, key: string): string | undefined => env[key]?.trim() || undefined;

function endpointFromEnv(env: Env, prefix: string): LlmEndpointConfig | null {
  const baseURL = envVal(env, `${prefix}_BASE_URL`);
  const apiKey = envVal(env, `${prefix}_API_KEY`);
  const model = envVal(env, `${prefix}_MODEL`);
  return baseURL && apiKey && model ? { baseURL, apiKey, model } : null;
}

/**
 * Reads `[primary]` or `[primary, fallback]` endpoints for an account type from env vars:
 * - `default`: `LLM_PRIMARY_*` and optional `LLM_FALLBACK_*`.
 * - `health`: `LLM_HEALTH_PRIMARY_*` and optional `LLM_HEALTH_FALLBACK_*`.
 *
 * When a `LLM_HEALTH_*_BASE_URL` is omitted (e.g. a shared gateway like FusAI where only the model
 * name changes), it reuses the parent gateway's `baseURL` and `apiKey`. When a distinct `BASE_URL`
 * is provided, its own `API_KEY` is required so credentials never cross providers. A dedicated
 * health config never falls back to `LLM_FALLBACK_*` (LGPD).
 */
export function readLlmEndpointsFromEnv(
  env: Env = process.env,
  accountType: AccountType = 'default',
): LlmEndpointConfig[] {
  if (accountType === 'default') {
    const primary = endpointFromEnv(env, 'LLM_PRIMARY');
    if (!primary) return [];
    const fallback = endpointFromEnv(env, 'LLM_FALLBACK');
    return fallback ? [primary, fallback] : [primary];
  }

  const healthModel = envVal(env, 'LLM_HEALTH_PRIMARY_MODEL');
  if (!healthModel) return [];

  const healthBase = envVal(env, 'LLM_HEALTH_PRIMARY_BASE_URL');
  const healthKey = envVal(env, 'LLM_HEALTH_PRIMARY_API_KEY');
  const primary: LlmEndpointConfig | null = healthBase
    ? healthKey
      ? { baseURL: healthBase, apiKey: healthKey, model: healthModel }
      : null
    : (() => {
        const inheritedBase = envVal(env, 'LLM_PRIMARY_BASE_URL');
        const inheritedKey = healthKey ?? envVal(env, 'LLM_PRIMARY_API_KEY');
        return inheritedBase && inheritedKey
          ? { baseURL: inheritedBase, apiKey: inheritedKey, model: healthModel }
          : null;
      })();
  if (!primary) return [];

  const fbModel = envVal(env, 'LLM_HEALTH_FALLBACK_MODEL');
  if (!fbModel) return [primary];

  const fbBase = envVal(env, 'LLM_HEALTH_FALLBACK_BASE_URL');
  const fbKey = envVal(env, 'LLM_HEALTH_FALLBACK_API_KEY');
  const fallback: LlmEndpointConfig | null = fbBase
    ? fbKey
      ? { baseURL: fbBase, apiKey: fbKey, model: fbModel }
      : null
    : { baseURL: primary.baseURL, apiKey: fbKey ?? primary.apiKey, model: fbModel };

  return fallback ? [primary, fallback] : [primary];
}

export interface LlmEnvOptions extends ResilienceOptions {
  /** Overrides endpoint client creation (used in tests to verify routing without network calls). */
  createClient?: (config: LlmEndpointConfig) => LlmClient;
}

function buildResilient(
  endpoints: LlmEndpointConfig[],
  env: Env,
  opts: LlmEnvOptions,
): LlmClient | null {
  if (endpoints.length === 0) return null;
  const timeoutMs = Number(envVal(env, 'LLM_TIMEOUT_MS')) || undefined;
  const { createClient, ...resilience } = opts;
  const make = createClient ?? ((c: LlmEndpointConfig) => new OpenAiCompatibleClient(c));
  return new ResilientLlmClient(endpoints.map(make), { timeoutMs, ...resilience });
}

/**
 * Builds the production client from `LLM_PRIMARY_*` and (optional) `LLM_FALLBACK_*` (or
 * `LLM_HEALTH_*` when `accountType` is `'health'`). Returns `null` when not configured.
 */
export function createLlmClientFromEnv(
  env: Env = process.env,
  opts: LlmEnvOptions = {},
  accountType: AccountType = 'default',
): LlmClient | null {
  return buildResilient(readLlmEndpointsFromEnv(env, accountType), env, opts);
}

/** Routes each request to the right LLM client based on the professional's account type. */
export interface LlmRouter {
  /** Picks the client for an account type (`health` falls back to `default` when not separately configured). */
  forAccount(accountType: AccountType): LlmClient | null;
  /** Picks the client directly from a professional's professions (`HEALTH_PROFESSIONS` → `'health'`). */
  forProfessions(professions: readonly Profession[]): LlmClient | null;
  /** True when health accounts have their own dedicated client instead of sharing `default`. */
  readonly hasDedicatedHealth: boolean;
}

/** Per-account-type LLM router: health accounts use their dedicated client when configured. */
export class AccountLlmRouter implements LlmRouter {
  readonly hasDedicatedHealth: boolean;
  private readonly defaultClient: LlmClient | null;
  private readonly healthClient: LlmClient | null;

  constructor(clients: { default: LlmClient | null; health?: LlmClient | null }) {
    this.defaultClient = clients.default;
    this.healthClient = clients.health ?? null;
    this.hasDedicatedHealth = this.healthClient !== null;
  }

  forAccount(accountType: AccountType): LlmClient | null {
    if (accountType === 'health') return this.healthClient ?? this.defaultClient;
    return this.defaultClient;
  }

  forProfessions(professions: readonly Profession[]): LlmClient | null {
    return this.forAccount(accountTypeFor(professions));
  }
}

/**
 * Builds an `LlmRouter` from `LLM_PRIMARY_*` / `LLM_FALLBACK_*` and optional
 * `LLM_HEALTH_PRIMARY_*` / `LLM_HEALTH_FALLBACK_*` env vars.
 */
export function createLlmRouterFromEnv(
  env: Env = process.env,
  opts: LlmEnvOptions = {},
): LlmRouter {
  return new AccountLlmRouter({
    default: createLlmClientFromEnv(env, opts, 'default'),
    health: createLlmClientFromEnv(env, opts, 'health'),
  });
}
