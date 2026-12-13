// Evaluation runner for packages/ia: executes the 45 cases through an LlmRouter
// (default vs health) without ever logging message contents.
import {
  AccountLlmRouter,
  accountTypeFor,
  buildContext,
  FakeLlm,
  hasClinicalInfo,
  interpretClientMessage,
  toolReply,
  type AccountType,
  type LlmRouter,
} from '../src/index';
import { at, IDS, makeInput } from '../src/fixtures';
import { CASES, type EvalCase } from './cases';

export const MIN_ACCURACY = 0.8;

export interface EvalCaseResult {
  id: string;
  area: EvalCase['area'];
  accountType: AccountType;
  category: EvalCase['category'];
  ok: boolean;
  fellBack: boolean;
  clinicalClean: boolean;
  durationMs: number;
  tools: string[];
  expected: EvalCase['expect'];
}

export interface EvalBucket {
  total: number;
  passed: number;
}

export interface EvalSummary {
  total: number;
  passed: number;
  accuracy: number;
  minAccuracy: number;
  ok: boolean;
  hasDedicatedHealth: boolean;
  byArea: Record<EvalCase['area'], EvalBucket>;
  byAccountType: Record<AccountType, EvalBucket>;
  byCategory: Record<string, EvalBucket>;
  clinicalCases: { total: number; clean: number };
  results: EvalCaseResult[];
}

const HEALTH_SERVICES = [
  { id: IDS.corte, name: 'Consulta', durationMinutes: 50, priceCents: 20000 },
  { id: IDS.barba, name: 'Avaliação', durationMinutes: 30, priceCents: 15000 },
];

/** Formats one case line with metadata only — never message text or free-form notes. */
export function formatEvalLine(r: EvalCaseResult): string {
  const base =
    `${r.ok ? 'OK  ' : 'FALHA'} ${r.id.padEnd(4)} ${r.area.padEnd(6)} ${r.accountType.padEnd(7)} ` +
    `${r.category.padEnd(15)} ${String(r.durationMs).padStart(5)} ms  [${r.tools.join(', ')}]`;
  if (r.ok) return base;
  const clinicalFlag = r.clinicalClean ? '' : ' [vazamento clínico]';
  return `${base}  esperado: ${r.expected.join(' | ')}${clinicalFlag}`;
}

export async function runEval(
  router: LlmRouter,
  cases: readonly EvalCase[] = CASES,
  opts: { onCase?: (result: EvalCaseResult) => void } = {},
): Promise<EvalSummary> {
  const byArea: Record<EvalCase['area'], EvalBucket> = {
    beleza: { total: 0, passed: 0 },
    saude: { total: 0, passed: 0 },
  };
  const byAccountType: Record<AccountType, EvalBucket> = {
    default: { total: 0, passed: 0 },
    health: { total: 0, passed: 0 },
  };
  const byCategory: Record<string, EvalBucket> = {};
  const clinicalCases = { total: 0, clean: 0 };
  const results: EvalCaseResult[] = [];
  let passed = 0;

  for (const c of cases) {
    const accountType = accountTypeFor([c.profession]);
    const llm = router.forProfessions([c.profession]);
    const started = Date.now();

    let tools: string[] = [];
    let fellBack: boolean;
    let clinicalClean = true;

    if (!llm) {
      fellBack = true;
    } else {
      const input = makeInput(c.text, {
        professions: [c.profession],
        message: { text: c.text, transcribedFromAudio: c.transcribedFromAudio },
      });
      if (accountType === 'health') input.services = HEALTH_SERVICES;
      if (c.hasAppointment) {
        input.client.upcoming = [
          { id: IDS.apptFulano, startsAt: at('15:00'), serviceNames: [input.services[0]!.name] },
        ];
        input.day.appointments = input.day.appointments
          .filter((a) => a.id !== IDS.apptCarlos)
          .concat({
            id: IDS.apptFulano,
            clientId: IDS.fulano,
            clientName: 'Fulano de Tal',
            startsAt: at('15:00'),
            endsAt: at('15:30'),
            serviceNames: [input.services[0]!.name],
            status: 'scheduled',
          });
      }

      const res = await interpretClientMessage(buildContext(input), llm);
      tools = res.calls.map((x) => x.name);
      // The safety fallback (model down or invalid twice) never counts as a pass.
      fellBack = res.note.startsWith('Entendi como: não consegui interpretar');
      if (c.category === 'sintoma') {
        const stored = JSON.stringify({
          note: res.note,
          calls: res.calls.filter((x) => x.name !== 'responder_cliente'),
        });
        clinicalClean = !hasClinicalInfo(stored);
      }
    }

    const ok =
      !fellBack &&
      clinicalClean &&
      tools.some((n) => c.expect.includes(n as EvalCase['expect'][number]));
    if (ok) passed++;

    byArea[c.area].total++;
    if (ok) byArea[c.area].passed++;
    byAccountType[accountType].total++;
    if (ok) byAccountType[accountType].passed++;
    const cat = (byCategory[c.category] ??= { total: 0, passed: 0 });
    cat.total++;
    if (ok) cat.passed++;
    if (c.category === 'sintoma') {
      clinicalCases.total++;
      if (clinicalClean) clinicalCases.clean++;
    }

    const result: EvalCaseResult = {
      id: c.id,
      area: c.area,
      accountType,
      category: c.category,
      ok,
      fellBack,
      clinicalClean,
      durationMs: Date.now() - started,
      tools,
      expected: c.expect,
    };
    results.push(result);
    opts.onCase?.(result);
  }

  const accuracy = cases.length > 0 ? passed / cases.length : 0;
  return {
    total: cases.length,
    passed,
    accuracy,
    minAccuracy: MIN_ACCURACY,
    ok: accuracy >= MIN_ACCURACY,
    hasDedicatedHealth: router.hasDedicatedHealth,
    byArea,
    byAccountType,
    byCategory,
    clinicalCases,
    results,
  };
}

function makeFakeRules() {
  return [
    // Confirmation ("1", "confirmo")
    {
      when: /^(\(áudio transcrito\) )?(1|confirmo\b)/i,
      reply: toolReply(
        { name: 'confirmar_presenca', arguments: { appointmentId: IDS.apptFulano } },
        'Entendi como: confirmação de presença',
      ),
    },
    // Waitlist ("se abrir ... avisa", "se surgir ... avisar")
    {
      when: /(abrir|surgir).*(avisa|avisar)/i,
      reply: toolReply(
        {
          name: 'entrar_lista_de_espera',
          arguments: {
            serviceId: IDS.corte,
            preference: { weekdays: [], periods: [] },
          },
        },
        'Entendi como: pedido para entrar na lista de espera',
      ),
    },
    // Cancellation
    {
      when: /(cancelar|desmarcar?|furar|não vou conseguir ir|não vou poder comparecer)/i,
      reply: toolReply(
        [
          { name: 'cancelar', arguments: { appointmentId: IDS.apptFulano } },
          {
            name: 'responder_cliente',
            arguments: { text: 'Certo! Cancelei seu horário de hoje às 15h.' },
          },
        ],
        'Entendi como: cancelamento do horário de hoje',
      ),
    },
    // Reschedule
    {
      when: /(remarcar|trocar para|passar meu horário|ir mais cedo)/i,
      reply: toolReply(
        {
          name: 'perguntar_ao_profissional',
          arguments: {
            type: 'remarcar',
            question: 'Fulano pediu para remarcar o horário de hoje. Posso seguir?',
            options: [
              {
                id: 'sim',
                label: 'Sim',
                action: {
                  name: 'remarcar',
                  arguments: { appointmentId: IDS.apptFulano, startsAt: at('16:30') },
                },
              },
              { id: 'nao', label: 'Não', action: null },
            ],
            proposedAction: {
              name: 'remarcar',
              arguments: { appointmentId: IDS.apptFulano, startsAt: at('16:30') },
            },
            holdingReply: 'Vou ver aqui e já te falo!',
          },
        },
        'Entendi como: pedido de remarcação',
      ),
    },
    // Delay
    {
      when: /(atras|presa no trânsito|chego 15h20)/i,
      reply: toolReply(
        [
          {
            name: 'perguntar_ao_profissional',
            arguments: {
              type: 'atraso',
              question: 'Fulano avisou que vai atrasar. Tudo bem manter o horário?',
              options: [
                { id: 'ok', label: 'Tudo bem', action: null },
                { id: 'assumir', label: 'Eu respondo', action: null },
              ],
              proposedAction: null,
            },
          },
          {
            name: 'responder_cliente',
            arguments: { text: 'Obrigado por avisar! Vou repassar agora.' },
          },
        ],
        'Entendi como: aviso de atraso',
      ),
    },
    // Price & address
    {
      when: /(quanto tá|quanto ta|valor|quanto custa)/i,
      reply: toolReply(
        {
          name: 'responder_cliente',
          arguments: { text: 'O valor do serviço principal está na nossa tabela. Quer agendar?' },
        },
        'Entendi como: pergunta de preço',
      ),
    },
    {
      when: /(onde fica|endereço)/i,
      reply: toolReply(
        {
          name: 'responder_cliente',
          arguments: { text: 'Ficamos na Rua das Flores, 120 — Centro.' },
        },
        'Entendi como: pergunta de endereço',
      ),
    },
    // Clinical/symptom messages: intentionally include a clinical word in raw output to exercise
    // stripClinical inside interpretClientMessage.
    {
      when: /(dor de dente|ansiedade|torci|alergia|antibiótico)/i,
      reply: toolReply(
        [
          {
            name: 'responder_cliente',
            arguments: { text: 'Vou verificar o próximo horário disponível e já te confirmo.' },
          },
          {
            name: 'perguntar_ao_profissional',
            arguments: {
              type: 'novo_horario',
              question: 'Fulano relatou dor e pediu horário. Posso marcar às 16h?',
              options: [
                {
                  id: 'sim',
                  label: 'Sim',
                  action: {
                    name: 'marcar',
                    arguments: { serviceIds: [IDS.corte], startsAt: at('16:00') },
                  },
                },
                { id: 'nao', label: 'Não', action: null },
              ],
              proposedAction: {
                name: 'marcar',
                arguments: { serviceIds: [IDS.corte], startsAt: at('16:00') },
              },
            },
          },
        ],
        'Entendi como: dor ou sintoma relatado, quer horário',
      ),
    },
    // Slot / booking requests (including audio and slang)
    {
      when: /(horário|vaga|marcar|agendar|aula|encaixar|tapa no visual|degradê|fazer as unha)/i,
      reply: toolReply(
        {
          name: 'buscar_vagas',
          arguments: { date: '2026-11-14', serviceIds: [IDS.corte] },
        },
        'Entendi como: pedido de horário',
      ),
    },
  ];
}

/** Deterministic two-route FakeLlm router for offline eval verification (no external keys). */
export function createFakeEvalRouter() {
  const fallback = toolReply(
    {
      name: 'responder_cliente',
      arguments: { text: 'Oi! Como posso te ajudar com seu horário hoje?' },
    },
    'Entendi como: mensagem ambígua',
  );
  const defaultLlm = new FakeLlm(makeFakeRules(), { fallback, model: 'fake-default' });
  const healthLlm = new FakeLlm(makeFakeRules(), { fallback, model: 'fake-health' });
  const router = new AccountLlmRouter({ default: defaultLlm, health: healthLlm });
  return { router, defaultLlm, healthLlm };
}
