import { describe, expect, it } from 'vitest';
import { CASES } from '../evals/cases';
import { createFakeEvalRouter, formatEvalLine, MIN_ACCURACY, runEval } from '../evals/runner';
import { FakeLlm } from './fake-llm';
import { AccountLlmRouter } from './llm';

describe('eval runner', () => {
  it('runs all 45 cases routing beauty to default and health to health with clinical stripping', async () => {
    const { router, defaultLlm, healthLlm } = createFakeEvalRouter();
    const lines: string[] = [];

    const summary = await runEval(router, CASES, {
      onCase: (r) => lines.push(formatEvalLine(r)),
    });

    expect(summary.total).toBe(45);
    expect(summary.accuracy).toBeGreaterThanOrEqual(MIN_ACCURACY);
    expect(summary.ok).toBe(true);
    expect(summary.hasDedicatedHealth).toBe(true);

    // Strict per-account-type routing: no health case hits defaultLlm, no default case hits healthLlm.
    expect(defaultLlm.requests).toHaveLength(summary.byAccountType.default.total);
    expect(healthLlm.requests).toHaveLength(summary.byAccountType.health.total);
    expect(defaultLlm.requests.length + healthLlm.requests.length).toBe(CASES.length);
    expect(summary.byAccountType.health.total).toBeGreaterThan(0);

    // Every symptom case is stripped of clinical words in stored fields.
    expect(summary.clinicalCases.total).toBe(5);
    expect(summary.clinicalCases.clean).toBe(5);

    // Output lines never log client message contents.
    const joined = lines.join('\n');
    for (const c of CASES) {
      if (c.text.length >= 6) expect(joined).not.toContain(c.text);
    }
  });

  it('never logs message contents even when a case fails, and marks summary failed below 80%', async () => {
    const down = new FakeLlm([], { fallback: new Error('unavailable') });
    const router = new AccountLlmRouter({ default: down });
    const sample = CASES.slice(0, 5);
    const lines: string[] = [];

    const summary = await runEval(router, sample, {
      onCase: (r) => lines.push(formatEvalLine(r)),
    });

    expect(summary.passed).toBe(0);
    expect(summary.ok).toBe(false);
    const joined = lines.join('\n');
    expect(joined).toContain('FALHA');
    for (const c of sample) {
      expect(joined).not.toContain(c.text);
    }
  });
});
