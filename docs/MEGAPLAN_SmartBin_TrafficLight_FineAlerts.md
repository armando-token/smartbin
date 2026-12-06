# MEGAPLAN · SmartBin Semáforo Interactivo, Alertas Dramáticas de Multa (\$1,000/día) y Celebración Verde 👍/👌

- **Proyecto:** SmartBin (`armando-token/smartbin`) · Base44 App ID `6b1481aa4d8b5efc5e182162`
- **Complementa a:** [MEGAPLAN_SmartBin_Pulse_Gamification.md](./MEGAPLAN_SmartBin_Pulse_Gamification.md)
- **Track:** ITCHATHON San Francisco (Dec 5, 2026) · **Challenge 2: *"Teach the bin — recycling feedback that knows your city's rules"***
- **Objetivo:** Convertir cada interacción de clasificación (Cámara IA en vivo, Voz WebRTC ChatGPT LIVE y consulta manual de reglas SF) en una respuesta emocional e imposible de ignorar: **aviso dramático con multa real en dólares cuando hay error (🔴 Semáforo Rojo)** y **refuerzo positivo interactivo con mano verde animada 👍/👌 cuando se hace bien (🟢 Semáforo Verde)**.

---

## 1. Psicología Conductual del Diseño (Por qué funciona en el segundo 0)

El 97% de los 10,700 eventos de contaminación detectados por los camiones de Recology SF en Rate Year 2025 nunca llegan a la persona frente al contenedor. Cuando un aviso es pasivo (texto plano pequeño), el usuario lo ignora en 0.5 segundos. Este módulo combina dos palancas probadas de economía conductual:

1. **Aversión a la pérdida visceral con cifra real en dólares (🔴 Semáforo Rojo):**
   - En lugar de un mensaje tibio (*"Wrong bin"*), SmartBin dispara una alerta de choque respaldada por la ordenanza real de San Francisco: **¡ALTO! ¡CUIDADO! Te puede caer una multa de hasta \$1,000/día (hasta \$30,000/mes) + 24 meses obligatorios de Zero Waste Facilitator**.
   - **Clave de credibilidad ante jueces (incluida Thao Chi Vu · RoadRunner/Compology):** El tono es urgente y exagerado en presencia visual para frenar la mano del usuario *antes* de tirar el residuo, pero **cada dólar y porcentaje citado es 100% real de SF Environment y Recology**:
     - **Compost Verde:** San Francisco reprueba la auditoría con solo **>5% de contaminación** → multa hasta **\$1,000/día** + **24 meses ZWF**.
     - **Reciclaje Azul:** San Francisco reprueba con **>10% de contaminación** → multa hasta **\$1,000/día** + **24 meses ZWF** + recargos de Recology (tarifas +12.24% Oct 2025).
     - **Basura Negra:** Desechar reciclables/compostables incumple la ordenanza obligatoria SF (**>25% umbral de auditoría**) → hasta **\$1,000/día** + contenedores más caros.
2. **Alivio instantáneo y recompensa social positiva (🔴 → 🟢 + Mano interactiva 👍/👌):**
   - El miedo sin salida paraliza; el miedo seguido de una acción simple de 1 segundo (*"¡Ya lo moví al contenedor correcto!"*) produce **alivio dopaminérgico inmediato**.
   - Al mover el residuo (o acertar a la primera), el semáforo **cambia de 🔴 ROJO a 🟢 VERDE brillante**, aparece una **mano verde animada e interactiva (👍 / 👌)** que el usuario puede tocar para celebrar (*High-Five!* + sonido alegre), muestra **`\$0 Fine Risk`** y suma XP + EcoCoins en **SmartBin Pulse**.

---

## 2. Máquina de Estados del Semáforo (`VerdictSignalState`)

```mermaid
flowchart LR
  Scan["Escaneo Camara IA\nVoz LIVE o Regla Manual SF"] --> Check{"Coincide con regla SF?"}
  Check -- "Error / Contenedor equivocado\nis_wrong_bin=true o comparison=move" --> Red["ROJO: STOP / FINE ALERT\nHasta $1,000/dia ($30,000/mes)\nPitido alerta + sacudida"]
  Check -- "Aun en la mano / Sin confirmar /\nFuera de SF / Borroso" --> Yellow["AMARILLO: CHECK\nApunta al contenedor correcto\nEvita hasta $1,000/dia"]
  Check -- "Contenedor correcto\ncomparison=correct o visible=recommended" --> Green["VERDE: MUY BIEN!\nMano animada interactiva 👍/👌\n$0 Fine Risk + chime alegre"]
  Red -- "Usuario pulsa 'Lo movi!' o dice\n'Ya lo movi' por Voz LIVE" --> Rescued["VERDE RESCATADO!\nAWESOME SAVE! Multa evitada\n+30/+35 XP · +15/+20 EcoCoins"]
  Yellow -- "Usuario confirma contenedor" --> Green
```

### Reglas exactas de activación

| Estado | Cuándo se activa (Cámara IA) | Cuándo se activa (Regla Manual) | Visual + Audio |
| :--- | :--- | :--- | :--- |
| **`danger` (🔴 Rojo)** | `latestVision.is_wrong_bin === true` y aún no rescatado | `guidance.comparison === 'move'` | Luz roja pulsante + tarjeta borde rojo + sacudida suave + caja **`UP TO $1,000/DAY`** + 3 chips (`$30,000/mo`, `>5% / >10% limit`, `24 mos ZWF`) + botón verde de rescate + pitido breve de alerta. |
| **`safe` (🟢 Verde)** | `!abstained && !is_wrong_bin && (visible_bin_stream === recommended_bin \|\| credited)` **o** rescatado tras moverlo | `guidance.comparison === 'correct'` (con `rescued=true` si acaba de moverlo desde rojo) | Luz verde con halo brillante + medallón interactivo **👍 / 👌** con rebote (tocarlo alterna 👍/👌, reproduce chime y suma *High-Fives*) + **`$0 Fine Risk`** + mensaje de felicitación. |
| **`caution` (🟡 Amarillo)** | `abstained === true` **o** ítem detectado en mano (`visible_bin_stream` es `none`/`unclear`) | `guidance.comparison === 'not_confirmed'` | Luz ámbar encendida + recordatorio de evitar multa de hasta **\$1,000/día** apuntando al contenedor correcto (o abstención segura fuera de SF / foto borrosa). |

---

## 3. Copy Dramático (EN / ES) por Contenedor Equivocado

### 3.1 Contaminación en Compost Verde (`wrongStream === 'compost'` — límite más estricto: 5%)
- **Titular EN:** `STOP! CAREFUL — UP TO $1,000/DAY FINE ALERT!`
- **Titular ES:** `¡ALTO! ¡CUIDADO CON LA MULTA DE HASTA $1,000/DÍA!`
- **Mensaje:** Advierte que San Francisco reprueba auditorías de compost con solo **5% de contaminación**, disparando hasta **\$1,000/día** (hasta **\$30,000/mes**) y **24 meses obligatorios de Zero Waste Facilitator**, e instruye mover `{item}` de inmediato a `{recommendedBin}`.

### 3.2 Contaminación en Reciclaje Azul (`wrongStream === 'recycling'` — límite: 10%)
- **Titular EN:** `HOLD IT! UP TO $1,000/DAY CONTAMINATION FINE RISK!`
- **Titular ES:** `¡DETENTE! ¡TE PUEDE CAER UNA MULTA DE HASTA $1,000/DÍA!`
- **Mensaje:** Advierte que superar el **10% de contaminación** en reciclaje azul en SF activa multas de hasta **\$1,000/día** (**\$30,000/mes**), **24 meses de ZWF** y recargos de Recology (+12.24%), e instruye mover `{item}` a `{recommendedBin}`.

### 3.3 Error en Basura Negra u otro flujo (`trash` / otro — límite: 25%)
- **Titular EN:** `STOP! DON’T RISK A $1,000/DAY SF FINE!`
- **Titular ES:** `¡CUIDADO! ¡RIESGO DE MULTA DE HASTA $1,000/DÍA!`
- **Mensaje:** Advierte que incumplir la ordenanza obligatoria de reciclaje y compostaje de SF expone a multas de hasta **\$1,000/día**, auditorías fallidas y facturas más caras de Recology.

### 3.4 Estado Verde (Correcto o Rescatado)
- **Correcto a la primera:** `VERY GOOD! Perfect sort · $0 Fine Risk!` / `¡MUY BIEN! Clasificación perfecta · $0 en multas`
- **Rescatado de Rojo → Verde:** `AWESOME SAVE! You dodged up to $1,000/day in fines!` / `¡SÚPER SALVADA! Evitaste hasta $1,000/día en multas`
- **Medallón interactivo:** Botón verde táctil con icono **👍 (`GREAT JOB!` / `¡MUY BIEN!`)** que al tocarlo alterna a **👌 (`OK! 100%`)**, dispara el chime ascendente y muestra el contador `🎉 High-five!`.

---

## 4. Especificación Técnica para Base44 CLI + Frontend React

### 4.1 Archivos y responsabilidades

| Archivo | Rol técnico |
| :--- | :--- |
| `apps/web/src/components/SortingVerdictSignal.tsx` | Componente reutilizable del **Semáforo 3 luces**, cálculo de perfil de multa SF (`buildSfFineRiskProfile`), caja dramática de dólares (`UP TO $1,000/DAY`, `$30,000/mo`, `>5%/10%/25%`, `24 mos ZWF`), botón de rescate y medallón interactivo verde **👍 / 👌**. |
| `apps/web/src/utils/verdictSound.ts` | Efectos sonoros ligeros con Web Audio API (`playFineAlertBeep` 2 tonos de advertencia + `playGreenSuccessChime` acorde mayor ascendente `C5-E5-G5-C6`). Seguro en SSR/Node/tests y tolerante a políticas de autoplay. |
| `apps/web/src/views/SmartBinCaptureView.tsx` | Integra `<SortingVerdictSignal />` en **dos puntos**: (1) veredicto de **Live Camera AI Scanner** (`camera-vision-verdict`) y (2) veredicto de **Quick Manual Rule Lookup** (`guidance-destination-*`). Mantiene estado `rescuedVisionKeys` / `rescuedManualItemId` para voltear el semáforo de 🔴 a 🟢 al confirmar rescate y acreditar XP/EcoCoins en `vw-gamification`. |
| `apps/web/src/styles/smartbin-calm.css` | Clases `.sb-verdict-signal` (`is-danger`, `is-caution`, `is-safe`), `.sb-traffic-housing`, `.sb-lamp` (`is-red`, `is-amber`, `is-green`, `.is-lit`), `.sb-fine-callout`, `.sb-fine-stakes-grid`, `.sb-rescue-fine-btn`, `.sb-ok-hand-btn` y animaciones (`sb-red-lamp-pulse`, `sb-green-lamp-glow`, `sb-danger-shake`, `sb-hand-pop`) con soporte Light/Dark, skins Calm OS, móvil `390×844` y `@media (prefers-reduced-motion: reduce)`. |
| `base44/functions/vw-ops-agents/handler.ts` | 1) En `analyze_camera_frame`: si `!abstained && sfActive && isWrongBin`, escala `spokenFeedback` y `actionInstruction` con advertencia hablada explícita de multa de hasta **\$1,000/día** y umbral `5%/10%`; si coincide con el contenedor correcto, celebra *"Green light! Great job — zero fine risk!"*.<br>2) En `create_live_voice_session`: actualiza `voiceInstructions` para que **ChatGPT LIVE Voice** advierta dramáticamente sobre multas de hasta **\$1,000/día** (**\$30,000/mes** + 24 meses ZWF) ante errores y celebre con energía en verde. |
| `apps/web/test/smartBinViews.test.tsx` | Pruebas unitarias SSR verificando luz roja (`data-active-light="red"`), cifra `UP TO $1,000/DAY`, `$30,000/mo`, `>10% limit`, `24 mos ZWF`, luz verde (`data-active-light="green"`), medallón `ok-hand-btn`, `$0 Fine Risk` e integración con `SmartBinCaptureView`. |

### 4.2 Contrato de Props de `SortingVerdictSignal`

```ts
export type VerdictSignalState = 'danger' | 'caution' | 'safe';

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
```

### 4.3 Compatibilidad y Garantías
- **Preservación de `data-testid`:** Mantiene todos los selectores existentes (`camera-vision-verdict`, `camera-vision-move-alert`, `vision-mistake-prevented-btn`, `vision-clean-sort-btn`, `guidance-comparison-move`, `guidance-comparison-correct`, `guidance-mistake-prevented-btn`, `guidance-clean-sort-btn`) + agrega `*-traffic-light`, `*-fine-callout`, `*-ok-hand-btn` y `*-cheer-pill`.
- **Accesibilidad:** `role="alert"` + `aria-live="assertive"` en 🔴 Rojo; `role="status"` + `aria-live="polite"` en 🟡 Amarillo y 🟢 Verde; contraste WCAG AA en tema claro, oscuro y todas las skins Calm OS; animaciones desactivadas automáticamente bajo `prefers-reduced-motion: reduce`.
- **Anti-alucinación geográfica:** Fuera de San Francisco (ej. `Oakland Depot · Non-SF`), SmartBin **nunca muestra multas de SF ni adivina reglas** — cae en estado 🟡 Amarillo de abstención segura.

---

## 5. Verificación y Despliegue desde Base44 CLI

Cuando quieras validar y desplegar esto desde tu sesión de Base44 CLI:

```bash
# 1. Pruebas frontend y handlers
npx --yes pnpm@10.34.9 --filter @veriwaste/web test
(cd base44 && ../node_modules/.bin/vitest run test/smartbinHandlers.test.ts)

# 2. Typecheck frontend + Deno + paridad shared
npx --yes pnpm@10.34.9 --filter @veriwaste/web exec tsc --noEmit
node base44/scripts/sync-shared.mjs --check
../node_modules/.bin/deno check --no-config base44/functions/vw-ops-agents/entry.ts base44/functions/vw-ops-agents/handler.ts

# 3. Deploy completo en Base44 (entidades, funciones y frontend compilado)
npx --no base44 deploy --yes --build
node base44/scripts/verify-smartbin-backend.mjs
```

---

## 6. Momento Estrella para el Video Demo (< 2 min)

1. **Escena de susto (10 s):** Apunta la cámara (o elige manualmente) **Caja de pizza grasosa** hacia **Reciclaje Azul** → se enciende el **🔴 Semáforo Rojo pulsante**, suena la alerta, aparece **`UP TO $1,000/DAY FINE RISK ($30,000/mo · 24 mos ZWF)`** y la voz advierte: *"STOP! Putting a greasy pizza box in blue recycling risks up to \$1,000 a day in San Francisco fines!"*
2. **Escena de rescate y recompensa (10 s):** Mueve la caja / pulsa **"I moved it to Green Compost — Dodge \$1,000/day fine!"** → el semáforo **salta en vivo a 🟢 VERDE**, aparece la **mano interactiva 👍/👌**, suena el chime alegre, muestra **`AWESOME SAVE! $0 Fine Risk`** y suma **`+35 XP · +20 EcoCoins`** en **SmartBin Pulse**.
