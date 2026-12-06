import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck, Sparkles, ThumbsUp } from 'lucide-react';
import type { WasteStream } from '@veriwaste/contracts';
import type { Locale } from '../i18n/translations';
import type { SortingDestination } from '../utils/sortGuidance';
import { playGreenSuccessChime } from '../utils/verdictSound';

export type VerdictSignalState = 'danger' | 'caution' | 'safe';

export interface FineRiskProfile {
  readonly dailyFineUsd: number;
  readonly monthlyExposureUsd: number;
  readonly zwfMonths: number;
  readonly auditLimitPct: number;
  readonly streamName: string;
  readonly scareHeadline: string;
  readonly scareBody: string;
}

export function buildSfFineRiskProfile(
  wrongStream: WasteStream | 'none' | 'unclear' | null | undefined,
  itemLabel: string,
  recommendedBin: SortingDestination | 'abstain',
  locale: Locale
): FineRiskProfile {
  const cleanItem = itemLabel.trim() || (locale === 'es' ? 'este residuo' : 'this item');
  const recLabel =
    recommendedBin === 'compost'
      ? locale === 'es'
        ? 'Compost (Verde)'
        : 'Green Compost'
      : recommendedBin === 'recycling'
      ? locale === 'es'
        ? 'Reciclaje (Azul)'
        : 'Blue Recycling'
      : recommendedBin === 'trash'
      ? locale === 'es'
        ? 'Basura (Negro)'
        : 'Black Trash'
      : locale === 'es'
      ? 'el contenedor correcto'
      : 'the correct bin';

  if (wrongStream === 'compost') {
    return {
      dailyFineUsd: 1000,
      monthlyExposureUsd: 30000,
      zwfMonths: 24,
      auditLimitPct: 5,
      streamName: locale === 'es' ? 'Compost Verde' : 'Green Compost',
      scareHeadline:
        locale === 'es'
          ? '¡ALTO! ¡CUIDADO CON LA MULTA DE HASTA $1,000/DÍA!'
          : 'STOP! CAREFUL — UP TO $1,000/DAY FINE ALERT!',
      scareBody:
        locale === 'es'
          ? `¡No tires ${cleanItem} en Compost Verde! San Francisco reprueba auditorías de compost con solo 5% de contaminación: te puede caer una multa de hasta $1,000 al día (hasta $30,000/mes) más 24 meses obligatorios de Zero Waste Facilitator. ¡Muévelo ahora a ${recLabel}!`
          : `Careful! Tossing ${cleanItem} into Green Compost can trigger up to $1,000/day in San Francisco fines (up to $30,000/mo)! SF fails compost audits at just 5% contamination — forcing 24 months of mandatory Zero Waste Facilitator oversight. Move it to ${recLabel} now!`,
    };
  }

  if (wrongStream === 'recycling') {
    return {
      dailyFineUsd: 1000,
      monthlyExposureUsd: 30000,
      zwfMonths: 24,
      auditLimitPct: 10,
      streamName: locale === 'es' ? 'Reciclaje Azul' : 'Blue Recycling',
      scareHeadline:
        locale === 'es'
          ? '¡DETENTE! ¡TE PUEDE CAER UNA MULTA DE HASTA $1,000/DÍA!'
          : 'HOLD IT! UP TO $1,000/DAY CONTAMINATION FINE RISK!',
      scareBody:
        locale === 'es'
          ? `¡Cuidado! Si arrojas ${cleanItem} al Reciclaje Azul contaminas el lote: superar el 10% en SF dispara multas de hasta $1,000 al día (hasta $30,000/mes), 24 meses de Zero Waste Facilitator y recargos de Recology (+12.24%). ¡Muévelo a ${recLabel}!`
          : `Careful! Dropping ${cleanItem} in Blue Recycling ruins the load — crossing SF's 10% contamination limit triggers up to $1,000/day in fines (up to $30,000/mo), 24 months of Zero Waste Facilitator, and Recology surcharges (+12.24% rates). Move it to ${recLabel}!`,
    };
  }

  return {
    dailyFineUsd: 1000,
    monthlyExposureUsd: 30000,
    zwfMonths: 24,
    auditLimitPct: 25,
    streamName: locale === 'es' ? 'Contenedor equivocado' : 'Wrong Bin',
    scareHeadline:
      locale === 'es'
        ? '¡CUIDADO! ¡RIESGO DE MULTA DE HASTA $1,000/DÍA!'
        : 'STOP! DON’T RISK A $1,000/DAY SF FINE!',
    scareBody:
      locale === 'es'
        ? `¡Atención! Tirar ${cleanItem} en el contenedor equivocado viola la ordenanza obligatoria de San Francisco y te expone a multas de hasta $1,000/día, auditorías fallidas y facturas más caras de Recology. ¡Muévelo a ${recLabel}!`
        : `Careful! Putting ${cleanItem} in the wrong bin violates SF's Mandatory Recycling & Composting Ordinance — risking fines up to $1,000/day, failed audits, and bigger Recology bills. Move it to ${recLabel} now!`,
  };
}

function formatBinBadgeName(bin: SortingDestination | 'abstain', locale: Locale): string {
  if (bin === 'recycling') return locale === 'es' ? 'Reciclaje Azul' : 'Blue Recycling';
  if (bin === 'compost') return locale === 'es' ? 'Compost Verde' : 'Green Compost';
  if (bin === 'trash') return locale === 'es' ? 'Basura Negra' : 'Black Trash';
  return locale === 'es' ? 'Sin verificar' : 'Unverified';
}

export interface SortingVerdictSignalProps {
  readonly state: VerdictSignalState;
  readonly rescued?: boolean;
  readonly locale: Locale;
  readonly itemLabel: string;
  readonly wrongBinStream?: WasteStream | 'none' | 'unclear' | null;
  readonly recommendedBin: SortingDestination | 'abstain';
  readonly abstainReason?: string | null;
  readonly actionRewardLabel?: string;
  readonly actionRewardBusy?: boolean;
  readonly actionRewardDone?: boolean;
  readonly actionRewardTestId?: string;
  readonly alertTestId?: string;
  readonly onConfirmAction?: () => void;
  readonly testIdPrefix?: string;
}

/**
 * Interactive Traffic Light (Red / Yellow / Green) + Dramatic SF Dollar Fine Alert
 * + Animated Green OK / Thumbs-Up Hand Celebration.
 */
export function SortingVerdictSignal({
  state,
  rescued = false,
  locale,
  itemLabel,
  wrongBinStream = null,
  recommendedBin,
  abstainReason = null,
  actionRewardLabel,
  actionRewardBusy = false,
  actionRewardDone = false,
  actionRewardTestId,
  alertTestId,
  onConfirmAction,
  testIdPrefix = 'verdict',
}: SortingVerdictSignalProps) {
  const [cheerCount, setCheerCount] = useState(0);
  const [handMode, setHandMode] = useState<'thumbs' | 'ok'>('thumbs');

  const risk = buildSfFineRiskProfile(wrongBinStream, itemLabel, recommendedBin, locale);
  const recLabel = formatBinBadgeName(recommendedBin, locale);

  const signalLabel =
    state === 'danger'
      ? locale === 'es'
        ? 'ALTO'
        : 'STOP'
      : state === 'safe'
      ? locale === 'es'
        ? 'MUY BIEN'
        : 'ALL GOOD'
      : locale === 'es'
      ? 'REVISA'
      : 'CHECK';

  function handleInteractiveHandTap() {
    playGreenSuccessChime();
    setCheerCount((c) => c + 1);
    setHandMode((m) => (m === 'thumbs' ? 'ok' : 'thumbs'));
  }

  return (
    <div
      className={`sb-verdict-signal is-${state}${rescued ? ' is-rescued' : ''}`}
      data-testid={`${testIdPrefix}-signal-card`}
      data-signal-state={state}
      role={state === 'danger' ? 'alert' : 'status'}
      aria-live={state === 'danger' ? 'assertive' : 'polite'}
    >
      {/* TRAFFIC LIGHT (SEMÁFORO) */}
      <div
        className="sb-traffic-light-col"
        data-testid={`${testIdPrefix}-traffic-light`}
        data-active-light={state === 'danger' ? 'red' : state === 'safe' ? 'green' : 'yellow'}
        aria-label={`Traffic light: ${signalLabel}`}
      >
        <div className="sb-traffic-housing">
          <span
            className={`sb-lamp is-red${state === 'danger' ? ' is-lit' : ''}`}
            aria-hidden="true"
          />
          <span
            className={`sb-lamp is-amber${state === 'caution' ? ' is-lit' : ''}`}
            aria-hidden="true"
          />
          <span
            className={`sb-lamp is-green${state === 'safe' ? ' is-lit' : ''}`}
            aria-hidden="true"
          />
        </div>
        <span className={`sb-traffic-caption is-${state}`}>{signalLabel}</span>
      </div>

      {/* MAIN MESSAGE BODY */}
      <div className="sb-verdict-body">
        {state === 'danger' && (
          <>
            <div className="sb-verdict-eyebrow is-danger" data-testid={alertTestId}>
              <ShieldAlert size={14} aria-hidden="true" />
              <span>
                {locale === 'es'
                  ? 'SEMÁFORO ROJO · ALERTA DE MULTA'
                  : 'RED LIGHT · CONTAMINATION FINE ALERT'}
              </span>
            </div>

            <div className="sb-verdict-headline is-danger">{risk.scareHeadline}</div>

            {/* EXAGGERATED / HIGH-IMPACT DOLLAR FINE REFERENCE */}
            <div className="sb-fine-callout" data-testid={`${testIdPrefix}-fine-callout`}>
              <div className="sb-fine-amount-row">
                <span className="sb-fine-amount-label">
                  {locale === 'es' ? 'Multa potencial en SF:' : 'SF Penalty Exposure:'}
                </span>
                <span className="sb-fine-amount-big">
                  UP TO ${risk.dailyFineUsd.toLocaleString('en-US')}/DAY
                </span>
              </div>
              <div className="sb-fine-stakes-grid">
                <div className="sb-fine-stake-chip">
                  <strong>${risk.monthlyExposureUsd.toLocaleString('en-US')}/mo</strong>
                  <span>{locale === 'es' ? 'Si persiste 30 días' : '30-day exposure'}</span>
                </div>
                <div className="sb-fine-stake-chip">
                  <strong>&gt;{risk.auditLimitPct}% limit</strong>
                  <span>{locale === 'es' ? 'Falla auditoría SF' : 'Fails SF audit'}</span>
                </div>
                <div className="sb-fine-stake-chip">
                  <strong>{risk.zwfMonths} mos ZWF</strong>
                  <span>{locale === 'es' ? 'Facilitador obligatorio' : 'Mandatory monitor'}</span>
                </div>
              </div>
            </div>

            <p className="sb-verdict-copy">{risk.scareBody}</p>

            {onConfirmAction && (
              <div className="sb-verdict-actions">
                <button
                  type="button"
                  className="vw-btn sb-rescue-fine-btn"
                  disabled={actionRewardBusy || actionRewardDone}
                  data-testid={actionRewardTestId}
                  onClick={onConfirmAction}
                >
                  <ShieldCheck size={16} aria-hidden="true" />
                  <span>
                    {actionRewardDone
                      ? locale === 'es'
                        ? '¡Movido y multa evitada! ✓'
                        : 'Moved & $1,000/day Fine Dodged! ✓'
                      : actionRewardBusy
                      ? locale === 'es'
                        ? 'Registrando…'
                        : 'Crediting…'
                      : actionRewardLabel ||
                        (locale === 'es'
                          ? `¡Ya lo moví a ${recLabel}! Evitar multa de $1,000/día`
                          : `I moved it to ${recLabel} — Dodge $1,000/day fine!`)}
                  </span>
                </button>
              </div>
            )}
          </>
        )}

        {state === 'safe' && (
          <>
            <div className="sb-verdict-eyebrow is-safe" data-testid={alertTestId}>
              <ShieldCheck size={14} aria-hidden="true" />
              <span>
                {rescued
                  ? locale === 'es'
                    ? 'SEMÁFORO VERDE · ¡MULTA EVITADA!'
                    : 'GREEN LIGHT · $1,000/DAY FINE DODGED!'
                  : locale === 'es'
                  ? 'SEMÁFORO VERDE · ¡EXCELENTE TRABAJO!'
                  : 'GREEN LIGHT · GREAT JOB!'}
              </span>
            </div>

            <div className="sb-verdict-safe-row">
              <div className="sb-verdict-safe-copy">
                <div className="sb-verdict-headline is-safe">
                  {rescued
                    ? locale === 'es'
                      ? '¡SÚPER SALVADA! Evitaste hasta $1,000/día en multas'
                      : 'AWESOME SAVE! You dodged up to $1,000/day in fines!'
                    : locale === 'es'
                    ? '¡MUY BIEN! Clasificación perfecta · $0 en multas'
                    : 'VERY GOOD! Perfect sort · $0 Fine Risk!'}
                </div>

                <p className="sb-verdict-copy">
                  {locale === 'es'
                    ? `${itemLabel || 'Este residuo'} va exactamente en ${recLabel}. Estás protegiendo a tu edificio de las multas de hasta $1,000/día de San Francisco.`
                    : `${itemLabel || 'This item'} belongs right in ${recLabel}. You're keeping your building clean and safe from San Francisco's $1,000/day contamination fines!`}
                </p>

                <div className="sb-safe-chips">
                  <span className="sb-safe-chip">
                    <CheckCircle2 size={13} aria-hidden="true" />
                    $0 Fine Risk
                  </span>
                  <span className="sb-safe-chip">
                    <Sparkles size={13} aria-hidden="true" />
                    {locale === 'es' ? 'Ahorro vs. $1,000/día' : 'Safe vs. $1,000/day SF penalty'}
                  </span>
                  {cheerCount > 0 && (
                    <span className="sb-safe-chip is-cheer" data-testid={`${testIdPrefix}-cheer-pill`}>
                      🎉 {cheerCount === 1 ? 'High-five!' : `${cheerCount}× High-fives!`}
                    </span>
                  )}
                </div>
              </div>

              {/* INTERACTIVE ANIMATED OK / THUMBS-UP HAND MEDALLION */}
              <button
                type="button"
                className={`sb-ok-hand-btn${cheerCount > 0 ? ' is-cheered' : ''}`}
                data-testid={`${testIdPrefix}-ok-hand-btn`}
                onClick={handleInteractiveHandTap}
                title={
                  locale === 'es'
                    ? '¡Toca la mano verde para celebrar!'
                    : 'Tap the green OK hand to celebrate!'
                }
                aria-label={
                  locale === 'es'
                    ? 'Mano verde de muy bien — tocar para celebrar'
                    : 'Green OK thumbs-up hand — tap to celebrate'
                }
              >
                <span className="sb-ok-hand-ring" aria-hidden="true" />
                <span className="sb-ok-hand-emoji" aria-hidden="true">
                  {handMode === 'thumbs' ? (
                    <ThumbsUp size={28} strokeWidth={2.4} />
                  ) : (
                    <span style={{ fontSize: 28, lineHeight: 1 }}>👌</span>
                  )}
                </span>
                <span className="sb-ok-hand-label">
                  {handMode === 'thumbs'
                    ? locale === 'es'
                      ? '¡MUY BIEN!'
                      : 'GREAT JOB!'
                    : 'OK! 100%'}
                </span>
              </button>
            </div>

            {onConfirmAction && (
              <div className="sb-verdict-actions">
                <button
                  type="button"
                  className="vw-btn vw-btn-secondary sb-action-reward-btn"
                  disabled={actionRewardBusy || actionRewardDone}
                  data-testid={actionRewardTestId}
                  onClick={onConfirmAction}
                >
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <span>
                    {actionRewardDone
                      ? locale === 'es'
                        ? 'Verificado y acreditado ✓'
                        : 'Verified & Credited ✓'
                      : actionRewardBusy
                      ? locale === 'es'
                        ? 'Acreditando…'
                        : 'Crediting…'
                      : actionRewardLabel ||
                        (locale === 'es' ? 'Confirmar acierto (+XP)' : 'Confirm clean sort (+XP)')}
                  </span>
                </button>
              </div>
            )}
          </>
        )}

        {state === 'caution' && (
          <>
            <div className="sb-verdict-eyebrow is-caution" data-testid={alertTestId}>
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {recommendedBin === 'abstain'
                  ? locale === 'es'
                    ? 'SEMÁFORO AMARILLO · VERIFICAR REGLA LOCAL'
                    : 'YELLOW LIGHT · VERIFY BEFORE TOSSING'
                  : locale === 'es'
                  ? 'SEMÁFORO AMARILLO · CONFIRMA TU CONTENEDOR'
                  : 'YELLOW LIGHT · CHECK BEFORE YOU DROP'}
              </span>
            </div>

            <div className="sb-verdict-headline is-caution">
              {recommendedBin === 'abstain'
                ? locale === 'es'
                  ? 'Espera — no adivines el contenedor'
                  : 'Hold on — do not guess the bin'
                : locale === 'es'
                ? `Apunta a ${recLabel} para evitar multas de hasta $1,000/día`
                : `Aim for ${recLabel} — avoid up to $1,000/day SF fines!`}
            </div>

            <p className="sb-verdict-copy">
              {recommendedBin === 'abstain'
                ? abstainReason ||
                  (locale === 'es'
                    ? 'Asegúrate de verificar la guía local antes de desechar.'
                    : 'Verify your city recycling guide or move closer for a clearer scan.')
                : locale === 'es'
                ? `En San Francisco un error de contaminación puede costar hasta $1,000/día. Coloca ${itemLabel || 'el residuo'} en ${recLabel} y confirma para encender el semáforo en VERDE.`
                : `In San Francisco, a contamination mistake risks up to $1,000/day in fines. Place ${itemLabel || 'this item'} into ${recLabel} and confirm below to turn the light GREEN!`}
            </p>

            {onConfirmAction && recommendedBin !== 'abstain' && (
              <div className="sb-verdict-actions">
                <button
                  type="button"
                  className="vw-btn vw-btn-primary sb-action-reward-btn"
                  disabled={actionRewardBusy || actionRewardDone}
                  data-testid={actionRewardTestId}
                  onClick={onConfirmAction}
                >
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <span>
                    {actionRewardDone
                      ? 'Verified & Credited ✓'
                      : actionRewardBusy
                      ? 'Crediting…'
                      : actionRewardLabel || `Place in ${recLabel} & Go Green!`}
                  </span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
