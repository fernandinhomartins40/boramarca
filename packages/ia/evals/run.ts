// Evaluation against the LLM (plan section 15). Outside the quality gate: runs with keys, or
// deterministically with `--fake` / `EVAL_USE_FAKE=1` to exercise the pipeline and routing offline.
// Usage:
//   pnpm eval            (reads LLM_PRIMARY_* / LLM_FALLBACK_* and optional LLM_HEALTH_* from env)
//   pnpm eval -- --fake  (runs all 45 cases offline with FakeLlm default + health routes)
import { createLlmRouterFromEnv } from '../src/index';
import { CASES } from './cases';
import { createFakeEvalRouter, formatEvalLine, runEval } from './runner';

const useFake =
  process.argv.includes('--fake') ||
  process.env.EVAL_USE_FAKE === '1' ||
  process.env.EVAL_USE_FAKE === 'true';

const router = useFake
  ? createFakeEvalRouter().router
  : createLlmRouterFromEnv(process.env, { timeoutMs: 30_000 });

if (useFake) {
  console.log(
    '[eval] modo fake (FakeLlm, rotas default + health) — sem chamadas externas; valide também com chaves reais.',
  );
} else if (!router.forAccount('default') && !router.forAccount('health')) {
  console.log(
    '[eval] LLM_PRIMARY_BASE_URL / LLM_PRIMARY_API_KEY / LLM_PRIMARY_MODEL ausentes: avaliação pulada. ' +
      'Configure as variáveis (e opcionalmente LLM_HEALTH_PRIMARY_* para saúde) ou rode com --fake.',
  );
  process.exit(0);
}

const summary = await runEval(router, CASES, {
  onCase: (r) => console.log(formatEvalLine(r)),
});

console.log(
  `\n[eval] total: ${summary.passed}/${summary.total} (${(summary.accuracy * 100).toFixed(0)}%) — mínimo ${summary.minAccuracy * 100}%`,
);
console.log(
  `[eval] rotas: default=${summary.byAccountType.default.passed}/${summary.byAccountType.default.total}, ` +
    `health=${summary.byAccountType.health.passed}/${summary.byAccountType.health.total} ` +
    `(rota saúde dedicada: ${summary.hasDedicatedHealth ? 'sim' : 'não'})`,
);
console.log(
  `[eval] privacidade clínica (categoria sintoma): ${summary.clinicalCases.clean}/${summary.clinicalCases.total} sem vazamento em campos armazenados`,
);
process.exit(summary.ok ? 0 : 1);
