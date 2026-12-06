# MEGAPLAN · SmartBin Pulse: Sistema de Incentivos, Gamificación Conductual, Liga de Cuadra y Tienda Virtual

- **Proyecto:** SmartBin (`armando-token/smartbin`) · Base44 App ID `6b1481aa4d8b5efc5e182162`
- **Hackathon / Track:** ITCHATHON San Francisco (Dec 5, 2026) · **Challenge 2: *"Teach the bin — recycling feedback that knows your city's rules"***
- **Fecha:** 2026-12-05
- **Estado del documento:** Especificación conductual, económica y técnica lista para implementación directa en el repositorio actual (`apps/web` + `base44`).

---

## 1. Resumen Ejecutivo y Alineación Estratégica con Challenge 2

### 1.1 El problema que resuelve SmartBin Pulse
El diagnóstico del Challenge 2 expone una falla estructural de feedback:
- **97% de los errores nunca llegan al usuario:** En Rate Year 2025, las cámaras en camiones de Recology SF detectaron **10,700 eventos de contaminación**, pero solo salieron **286 cartas** (y dirigidas a quien paga la factura, no a quien arrojó el residuo).
- **Reglas confusas y locales:** ~19% de lo que entra al contenedor azul en SF no se recicla; 39% de los estadounidenses cree que las bolsas plásticas sueltas van al reciclaje; en SF una caja de pizza grasosa va al **compost**, mientras en otras ciudades no existe compostaje.
- **Riesgo financiero real:** En San Francisco, superar **10% de contaminación en reciclaje o 5% en compost** dispara **24 meses obligatorios de Zero Waste Facilitator** y multas de hasta **\$1,000/día** (con tarifas de Recology que subieron 12.24% en Oct 2025).
- **El mandato explícito del Challenge 2:**
  > *"Show a person changing what they do, not just a classifier."*  
  > *"Think about: could a person or a business get instant feedback on how well they recycle, the way an **Oura ring** gives feedback on your health?"*

**SmartBin** ya resuelve la mitad técnica del problema: guía determinista con reglas oficiales de SF Environment, visión de cámara en vivo (`analyze_camera_frame`), voz en tiempo real (`ChatGPT Live WebRTC`), detección GPS de área/sitio, captura con cola offline y cierre verificado de acciones correctivas.

Lo que faltaba era el **motor de hábito y retención continua**: **SmartBin Pulse**, una nueva sección funcional (`Pulse & Rewards`) que cierra el ciclo de comportamiento para que residentes, empleados y equipos **quieran volver cada día, corrijan errores antes de contaminar y compitan en positivo por tener la cuadra y el edificio más limpios**.

### 1.2 Alineación con la Rúbrica ITCHATHON (25 puntos)

| Criterio (Puntaje) | Cómo lo potencia SmartBin Pulse |
| :--- | :--- |
| **1. ¿Ataca el dolor real? (5 pts)** | Convierte un error invisible (97% sin feedback) en corrección inmediata al instante de tirar el residuo y demuestra cambio real de conducta (*"Mistake Prevented"*). |
| **2. ¿Fácil de adoptar? (5 pts)** | Vive dentro del mismo shell **SmartBin Calm OS** (sin entrenamiento); en 10 segundos el usuario ve su **Bin Health Ring**, su racha y cómo va su cuadra por GPS. |
| **3. ¿Costo y ROI claros? (5 pts)** | Conecta directamente el puntaje limpio del sitio con el umbral legal de SF (`<10%` azul / `<5%` verde) y el ahorro frente a multas de hasta **\$1,000/día** + 24 meses de ZWF. |
| **4. ¿Qué hiciste para conseguir cliente? (10 pts · doble peso)** | Da una narrativa irresistible para mostrar en 30 segundos a dueños de cafés/restaurantes/edificios en **Bryant St / SoMa**: *"Tu equipo gana rachas y perks sin costo mientras tu local evita multas de Recology"*. |

### 1.3 Regla de Honestidad y Transparencia del Hackathon
- **Base previa al evento:** Arquitectura base de VeriWaste OS (contratos, RBAC, almacenamiento privado, pipeline Base44).
- **Construido hoy (Dec 5):** Re-enfoque SmartBin Challenge 2, reglas deterministas de SF Environment, ChatGPT Live Voice + visión de cámara, detección GPS, rediseño Calm OS y el nuevo módulo **SmartBin Pulse** (Score Oura + economía dual XP/EcoCoins + Tienda de Skins + Liga de Cuadra).
- **Benchmark comunitario transparente:** Cuando un piloto tiene pocos edificios reales registrados, los vecinos/bloques de referencia en la Liga de Cuadra se muestran claramente etiquetados como **`Pilot Benchmark · SF Synthetic`** junto a los datos reales verificados del usuario y sus sitios en Base44.

---

## 2. Arquitectura Conductual: Cómo Mantener a la Gente Siempre Incentivada

Basado en evidencia de **economía conductual** y sistemas de alta retención (**Duolingo**, **Opower / Schultz & Cialdini**, **Finch**, **Forest**, **Habitica**, **Recyclebank**, **Litterati**, **Scrapp** y **Oscar Sort**), una app de reciclaje falla si solo pone "puntos y una tabla". Para sostener la motivación a lo largo de meses, SmartBin Pulse opera **cuatro loops de hábito acoplados** y **cinco contramedidas anti-trampa**.

### 2.1 Los 4 Loops de Hábito

```mermaid
flowchart LR
  L1["1. Loop Inmediato (0-5s)\nEn el contenedor\nGuia / Camara -> 'Movido!' -> +30 XP + EcoCoins"] --> L2["2. Loop Diario (24h)\nProteccion de Racha\nStreak + Streak Shield + Mision Diaria"]
  L2 --> L3["3. Loop Semanal (7d)\nNorma Social Hiperlocal\nLiga de Cuadra/Edificio + Meta Colectiva"]
  L3 --> L4["4. Loop Mensual (Identidad)\nOura Ring + Coleccion\nBin Health Score + Skins + Mascota + ROI SF"]
```

1. **Loop Inmediato (0–5 segundos — Condicionamiento operante positivo):**
   - **Problema:** La gente siente vergüenza o molestia si una app solo le dice *"Error, lo tiraste mal"*.
   - **Diseño SmartBin:** Cuando el usuario elige o apunta un artículo al contenedor equivocado (`comparison === 'move'` o `is_wrong_bin === true`), la app convierte el error en un **momento de héroe**: muestra un CTA táctil **"Lo moví al contenedor correcto (+30 XP · +15 EcoCoins)"**. Así premiamos el *cambio de conducta real*, no la perfección previa.
2. **Loop Diario (24 horas — Aversión a la pérdida segura estilo Duolingo):**
   - **Racha Limpia (`🔥 Clean Streak`):** Días civiles consecutivos (`America/Los_Angeles`) con al menos 1 acción verificada y sin contaminaciones abiertas sin atender.
   - **Streak Shield (Escudo de Racha):** Inspirado en el *Streak Freeze* de Duolingo. Evita el *"shame churn"* (abandono total cuando un usuario pierde su racha por un fin de semana o día libre). Se puede comprar con EcoCoins en la tienda (máx. 2 acumulados) y se activa automáticamente si falta un día.
   - **Micro-misión diaria rotativa:** Evita la monotonía (ej.: *"Verifica 1 artículo difícil de SF hoy"*, *"Revisa 1 foto de contenedor con calidad ok"*, *"Salva 1 error antes de tirar"*).
3. **Loop Semanal (7 días — Comparación social hiperlocal estilo Opower + Duolingo Leagues):**
   - **Comparación por cuadra / edificio, nunca global:** Los estudios de Opower demuestran que compararse con el promedio de la ciudad casi no cambia hábitos, pero compararse con **tu cuadra, edificio o comercios vecinos** (usando nuestro `DetectedLocationContext` GPS + `Site.postal_code`/`address_line1`) sí genera presión social positiva.
   - **Ligas segmentadas (tiers de ~15–30 pares):** *Neighborhood Seed → Street Steward → Block Captain → SF Zero-Waste Diamond*. Subir al Top 3 se siente siempre alcanzable.
   - **Meta Colectiva de Cuadra (estilo Duolingo Friend Quest / Habitica Party / Recyclebank):** Cada acción limpia individual suma a una barra compartida de la cuadra/edificio (*"SoMa · Howard & Bryant: 42/50 acciones limpias esta semana → Desbloquea Sello Zero-Waste de Cuadra"*).
4. **Loop Mensual / Largo Plazo (Identidad, Expresión y Propósito — estilo Oura + Finch + Forest):**
   - **Bin Health Ring (0–100):** Métrica estilo Oura Ring que resume la "salud de reciclaje" del usuario/sitio en un vistazo.
   - **Expresión personal y colección:** Skins de interfaz Calm OS, mascota/compañero SmartBin personalizable (`Bino`), marcos de perfil visibles en la Liga de Cuadra y badges temáticos de SF.
   - **Puente a impacto real (motivación intrínseca):** Muestra contaminación evitada y cumplimiento del estándar SF (`<10%` azul / `<5%` verde) para que el usuario sienta propósito cívico, no solo puntos vacíos.

### 2.2 Matriz de Anti-Patrones Conductuales y Contramedidas Obligatorias

| Riesgo comprobado en estudios | Qué pasa si se ignora | Contramedida exacta en SmartBin Pulse |
| :--- | :--- | :--- |
| **Ley de Goodhart / Reward Hacking** (estudios en smart bins) | Si premias volumen o clics, la gente spamea acciones o mete basura en reciclaje para ganar XP. | **Solo acciones verificadas con tope diario, cooldown e idempotencia.** Mayor XP para *errores prevenidos*, *fotos limpias confirmadas* y *acciones correctivas cerradas*. Nunca XP infinito por repetir el mismo clic. |
| **Efecto Boomerang** (Schultz & Cialdini, 2007 en Opower) | Si un vecino top ve que está muy por encima del promedio, se relaja y empeora su desempeño. | **Norma injuntiva obligatoria** junto a la descriptiva: quienes lideran reciben aprobación social explícita (*"Top 10% en Howard St ✨ · Estándar SF Zero Waste"*). |
| **Overjustification / Crowding Out** | Pagar dinero directo por cada acción destruye el hábito cívico cuando se corta el pago. | Recompensas basadas en **estatus, skins, progreso de identidad y metas comunitarias**. Los perks físicos (café/descuento) se atan a **hitos colectivos o rachas altas**, nunca a clics individuales. |
| **Shame Churn** (Duolingo) | Perder una racha de 14 días por 1 olvido provoca abandono definitivo de la app. | **Streak Shield** automático + recuperación suave (*"Vuelve hoy y protege tu nivel"*). |
| **Shaming vecinal / Privacidad** | Exhibir quién es "el peor vecino" causa rechazo, conflictos y desinstalaciones. | Ranking **100% positivo**: muestra Top N, tu posición relativa, distancia al siguiente escalón y progreso colectivo. Sin lista pública de "peores". |
| **Fatiga de Gamificación** | Tras 2–3 semanas, los mismos badges dejan de emocionar. | **Misiones diarias/semanales rotativas**, skins de temporada de SF y evolución visual del **Bin Health Ring** y la mascota. |

---

## 3. Economía Virtual Dual (XP + EcoCoins), Score Oura, Badges y Tienda

### 3.1 Por qué Economía Dual y NO "gastar XP" directamente
Un error clásico al gamificar es permitir que el usuario *gaste su XP* en la tienda: si gastar 100 XP te baja de Nivel 4 a Nivel 3 o te hace perder el #1 de la cuadra, la aversión a la pérdida hace que **nadie use la tienda**.

**Solución SmartBin (patrón Duolingo Gems / Finch Rainbow Stones):**
- **`XP` (Experiencia — Solo sube, nunca se gasta):** Define tu **Nivel (Lv 1–10)**, tu posición en la **Liga de Cuadra** y tu rango de maestría.
- **`EcoCoins` (`🪙` — Moneda gastable de la tienda):** Se ganan **simultáneamente con cada acción verificada** (proporcional al XP ganado). Se gastan libremente en **Streak Shields, App Skins, Mascot Skins, Marcos, Títulos y Perks** sin perder nunca tu Nivel ni tu lugar en el ranking.
- *En UI:* Mostramos ambos en armonía (`+30 XP · +15 EcoCoins`) con un tooltip claro: *"XP raises your rank forever · EcoCoins unlock skins & shields in the Shop"*.

### 3.2 Tabla de Fuentes de XP y EcoCoins (Reglas Anti-Trampa en Servidor)

| Código de Evento (`event_type`) | Disparador verificado | XP | EcoCoins | Regla Anti-Gaming (Backend) |
| :--- | :--- | :---: | :---: | :--- |
| `mistake_prevented` | Guía determinista o cámara detecta contenedor incorrecto (`comparison === 'move'` o `is_wrong_bin`) y el humano confirma **"Moved to right bin"**. | **+30** | **+15** | Tope: **5/día** por usuario · Cooldown 60s por `(site_id, item_id)` · `idempotency_key` único. |
| `clean_sort_verified` | Consulta de guía con acierto confirmado (`comparison === 'correct'`). | **+15** | **+8** | Tope: **6/día** · Máx. 2 veces/día el mismo `item_id` (evita farmear el mismo botón). |
| `vision_scan_verified` | Escaneo en vivo `analyze_camera_frame` con `quality_status === 'ok'` y `abstained === false` + confirmación del usuario. | **+35** | **+20** | Tope: **5/día** · Vinculado al hash/timestamp de la sesión de escaneo. |
| `clean_photo_confirmed` | Hook automático en `vw-evidence` (`confirm_evidence`) cuando `confirmation_status === 'confirmed'`, `quality_status === 'ok'` y sin etiquetas de contaminación cruzada. | **+40** | **+25** | **1× exacto** por `BinPhotoEvidence.vw_id` (`idempotency_key = "ev_confirm:" + evidenceId`). |
| `corrective_action_closed` | Hook automático en `vw-rsco-deposits` (`close_corrective_action`) cuando se cierra con foto de seguimiento válida. | **+60** | **+35** | **1× exacto** por `CorrectiveAction.vw_id` (`idempotency_key = "ca_close:" + actionId`). |
| `daily_quest_claimed` | Completar la misión diaria rotativa (ej. 2 verificaciones limpias hoy). | **+40** | **+30** | **1× por fecha civil** (`America/Los_Angeles`). |
| `streak_milestone` | Alcanzar racha de 3, 7, 14 o 30 días limpios. | **+50 a +250** | **+30 a +150** | **1× por hito** (`streak_milestone:3`, `:7`, `:14`, `:30`). |
| `block_quest_bonus` | La cuadra/sitio alcanza la meta semanal compartida. | **+50** | **+40** | **1× por semana ISO** y sitio. |

> **Multiplicador de Boost:** Si el usuario activó un **2× Clean Shift Boost (30 min)** desde la tienda, los eventos verificados multiplican `xp_delta` × 2 (mantiene intactos los topes diarios y cooldowns).

### 3.3 Curva de Niveles (Endowed Progress Effect)
Los primeros niveles llegan rápido (en los primeros 2–3 minutos de uso durante el demo) para activar el *Endowed Progress Effect*, y luego escalan con curva cuadrática suave:

| Nivel | Título | XP Requerido | Desbloqueo automático |
| :---: | :--- | :---: | :--- |
| **1** | Bin Rookie | 0 | Skin *Calm Alabaster* + Mascota *Classic* |
| **2** | Sort Scout | 60 | Acceso a Liga de Cuadra + +10 EcoCoins bonus |
| **3** | Compost Ally | 150 | Título *"Compost Ally"* |
| **4** | Street Steward | 280 | Marco *Emerald Ring* descuento 20% |
| **5** | SF Zero-Waste Pro | 450 | 1 **Streak Shield** gratis |
| **6** | Contamination Hunter | 680 | Título *"Contamination Hunter"* |
| **7** | Block Captain | 980 | Sello dorado en Liga de Cuadra |
| **8** | Bay Guardian | 1,350 | Mascota especial desbloqueable |
| **9** | Recology Whisperer | 1,800 | Marco animado sutil |
| **10** | Zero-Waste Legend | 2,400 | Título *"SF Zero-Waste Legend"* |

### 3.4 Fórmula del "Bin Health Score" (0–100 · Estilo Oura Ring) + ROI SF
Calculado de forma **100% determinista** a partir de datos reales del sitio (`BinPhotoEvidence`, `CorrectiveAction`, `GamificationEventLedger`):

$$\text{BinHealthScore} = \text{round}\big(0.50 \cdot S_{\text{accuracy}} + 0.30 \cdot S_{\text{consistency}} + 0.20 \cdot S_{\text{resolution}}\big)$$

- **$S_{\text{accuracy}}$ (0–100, peso 50%):** Proporción de observaciones limpias confirmadas y errores prevenidos frente a contaminaciones detectadas en los últimos 14 días (si no hay eventos aún, arranca en estado neutro `—` *"Scan your first item to calibrate"* — nunca inventa un 100 falso).
- **$S_{\text{consistency}}$ (0–100, peso 30%):** Basado en la racha limpia actual: $\min(100, 40 + \text{current\_streak\_days} \times 10)$ cuando hay actividad reciente.
- **$S_{\text{resolution}}$ (0–100, peso 20%):** $100 - (\text{open\_corrective\_actions} \times 25)$ acotado a `[0, 100]` (incentiva a supervisores/vecinos a cerrar contaminaciones abiertas con foto de seguimiento).

**Indicador de Riesgo Legal y ROI SF (conectado directamente al Score):**
- Calcula tasa estimada de contaminación observada por flujo (`recycling` límite **10%**, `compost` límite **5%**).
- **Estado `SF Audit Safe` (verde):** *"Bajo límite de SF Environment (<10% azul / <5% verde) · Exposición evitada: hasta \$1,000/día en multas + 24 meses de Zero Waste Facilitator."*
- **Estado `Audit Warning` (ámbar/rojo):** *"Atención: X acciones correctivas abiertas. Ciérralas con foto de seguimiento (+60 XP) para recuperar el SF Audit Shield."*

### 3.5 Catálogo de Badges (Atados a las Trampas Reales de SF)

| ID | Badge | Criterio verificable | Conexión con Challenge 2 |
| :--- | :--- | :--- | :--- |
| `badge_first_save` | **First Save** | 1er `mistake_prevented` confirmado | Prueba cambio de conducta inmediato |
| `badge_pizza_pro` | **Pizza Box Pro** | 1+ `greasy_pizza_box` redirigida/confirmada a `compost` | Regla estrella citada en el brief de SF |
| `badge_bag_buster` | **Bag Buster** | 1+ `plastic_bag_loose` o `soiled_film` alejada del azul suelto | Ataca el error del 39% citado en el brief |
| `badge_coffee_pro` | **Cup Detective** | 1+ verificación correcta de `coffee_cup_lined` / `compostable_cup` | Trampa #1 en oficinas y cafés de SoMa |
| `badge_clean_lens` | **Verified Eye** | 3+ `clean_photo_confirmed` de calidad `ok` | Calidad de evidencia para auditoría |
| `badge_fixer` | **Contamination Fixer** | 1+ `corrective_action_closed` con foto de seguimiento | Cierre real del loop operativo |
| `badge_streak_3` | **3-Day Spark** | Racha limpia de 3 días | Inicio de hábito |
| `badge_streak_7` | **7-Day Clean Streak** | Racha limpia de 7 días | Umbral de retención Duolingo |
| `badge_audit_shield` | **SF Audit Shield** | Sitio en `SF Audit Safe` con `BinHealthScore >= 85` | Evita multas SF \$1,000/día |
| `badge_block_top3` | **Block Top 3** | Ubicarse en el Top 3 de la Liga de Cuadra | Reconocimiento social (norma injuntiva) |

### 3.6 Catálogo de la Tienda Virtual (`SmartBin Shop`) — Skins, Utilidad y Premios de Bajo Costo

Diseñada con **equilibrio entre utilidad (retención), cosméticos (identidad, costo marginal \$0) y premios híbridos de bajo costo (piloto B2B2C)**:

#### Categoría 1 · Utilidad y Protección de Racha (Estilo Duolingo)
| `item_id` | Nombre | Costo | Efecto real en la app |
| :--- | :--- | :---: | :--- |
| `util_streak_shield` | **Streak Shield** | 50 🪙 | Protege tu racha automáticamente si faltas 1 día civil (máx. 2 en inventario). |
| `util_double_xp` | **2× Clean Shift (30m)** | 60 🪙 | Duplica el XP de acciones verificadas durante 30 minutos (ideal en cierre de turno o limpieza en casa). |

#### Categoría 2 · App Skins / Temas Calm OS (Implementados con `[data-skin]` + WCAG AA)
Cada skin modifica las variables CSS de `apps/web/src/styles/smartbin-calm.css` al instante y persiste en `GamificationProfile.active_skin_id` + `localStorage`:

| `item_id` | Skin | Costo | Estética (Light + Dark compatibles, WCAG AA) |
| :--- | :--- | :---: | :--- |
| `skin_calm_alabaster` | **Calm Alabaster** | Gratis (Default) | Alabastro cálido `#F9F9F7` / Charcoal `#141517` + acento azul `#1D5FD6`. |
| `skin_golden_gate` | **Golden Gate Terracotta** | 40 🪙 *(accesible en 1er demo!)* | Acento terracota SF `#C04A2B`, fondos crema cálido `#FBF8F4`, barra lateral arena. |
| `skin_sf_eucalyptus` | **SF Bay Eucalyptus** | 75 🪙 | Verde eucalipto `#156F5B`, acentos menta suave `#E7F4F0`, sensación biofílica serena. |
| `skin_solar_compost` | **Solar Compost Gold** | 110 🪙 | Ámbar orgánico `#A85D00`, oliva profundo `#2F6B3C`, acento cálido editorial. |
| `skin_midnight_bay` | **Midnight Bay Emerald** | 150 🪙 | Nocturno profundo `#0E151B` con esmeralda `#2DD4BF` y azul bahía `#38BDF8`. |

> **Nota UX clave para el hackathon:** Poner el primer skin (`skin_golden_gate`) en **40 EcoCoins** (y dar un pequeño saldo inicial o que se alcance con 2–3 acciones verificadas) permite **comprar y equipar una skin en vivo durante el video demo de 2 minutos**!

#### Categoría 3 · Mascot / Bin Companion Skins (`Bino` SVG — Estilo Finch / Duo)
Un compañero geométrico minimalista (SVG limpio de < 4 KB, acorde al diseño Calm OS) que vive en el header de **SmartBin Pulse** y reacciona a tu estado (*feliz si `Audit Safe`, pensativo si hay contaminaciones abiertas, celebrando al evitar un error*):

| `item_id` | Mascot Skin | Costo | Detalle visual SVG |
| :--- | :--- | :---: | :--- |
| `mascot_classic` | **Bino Classic** | Gratis | Tacho minimalista inteligente con visor limpio. |
| `mascot_fog_beanie` | **SF Fog Beanie** | 45 🪙 | Gorrito tejido estilo niebla de San Francisco. |
| `mascot_chef_hat` | **Zero-Waste Chef** | 80 🪙 | Gorro de chef (ideal para staff de cafés y restaurantes). |
| `mascot_gold_crown` | **Block Champion** | 180 🪙 *(o gratis al llegar #1 de cuadra)* | Corona dorada minimalista + brillo sutil. |

#### Categoría 4 · Identidad en el Ranking de Cuadra (Marcos y Títulos)
| `item_id` | Tipo | Nombre | Costo | Dónde se ve |
| :--- | :--- | :--- | :---: | :--- |
| `frame_emerald` | Marco | **Emerald Clean Ring** | 35 🪙 | Borde de tu avatar en la Liga de Cuadra |
| `frame_sf_bridge` | Marco | **Golden Gate Rim** | 70 🪙 | Borde terracota/oro en Liga y Perfil |
| `frame_audit_guard` | Marco | **Audit Shield Frame** | 120 🪙 | Borde con insignia de escudo verificado |
| `title_pizza_pro` | Título | **SF Pizza Box Pro** | 30 🪙 | Etiqueta debajo de tu nombre en el ranking |
| `title_compost_cap` | Título | **Compost Captain** | 60 🪙 | Etiqueta debajo de tu nombre en el ranking |
| `title_block_guard` | Título | **Block Guardian** | 100 🪙 | Etiqueta debajo de tu nombre en el ranking |

#### Categoría 5 · Premios Híbridos de Bajo Costo Real (Roadmap B2B2C / Piloto con Comercios)
Se muestran en una sub-sección claramente etiquetada como **`Community & Local Perks (Pilot Partner Preview)`**:
- **Costo real casi cero para el dueño del negocio** frente a multas de \$1,000/día:
  - ☕ **Coffee / Drink Perk (250 🪙):** Canjeable internamente en el café/restaurante del sitio (costo real ~\$0.80 para el dueño).
  - 🏆 **Employee / Neighbor of the Week Spotlight (150 🪙):** Destacado en el reporte semanal al manager o tablero del edificio.
  - 🌳 **Block Tree Milestone (Meta Colectiva — 0 🪙 individual):** Al completar 4 semanas seguidas en `SF Audit Safe`, el edificio/negocio dona 1 árbol urbano local (ej. *Friends of the Urban Forest*).

---

## 4. Expansión de Reglas Deterministas de San Francisco (`sortGuidance.ts`)

Actualmente `apps/web/src/utils/sortGuidance.ts` solo soporta **2 artículos** (`empty_glass_bottle`, `greasy_pizza_box`). Para que tanto la guía como los badges y la gamificación reflejen la realidad de San Francisco (respetando la regla *"rules must come from the city's official guide"* de SF Environment / SF Recycles), expandiremos `SORTING_RULES` a **7 artículos oficiales verificados** (`SORTING_RULES_VERSION = 'sf-2026-12-05-v2'`):

| `itemId` | Etiqueta EN / ES | Destino SF | Nota oficial y fuente verificada |
| :--- | :--- | :--- | :--- |
| `empty_glass_bottle` | Empty glass bottle / Botella de vidrio vacía | `recycling` | Solo botellas/frascos vacíos. Excluye vasos y cerámica. (`sfenvironment.org/sfrecycles/item/glass-bottles-empty`) |
| `greasy_pizza_box` | Greasy pizza box / Caja de pizza grasosa | `compost` | Cajas con grasa o comida van al compost verde en SF. (`sfenvironment.org/sfrecycles/item/greasy-pizza-boxes`) |
| `clean_cardboard` | Clean flattened cardboard / Cartón limpio y plano | `recycling` | Cartón limpio y seco aplanado va al azul. (Cartón encerado va al compost). (`sfenvironment.org/sfrecycles`) |
| `aluminum_can` | Empty aluminum can / Lata de aluminio vacía | `recycling` | Vacía y con enjuague ligero va al azul (también elegible CRV). (`sfenvironment.org/sfrecycles`) |
| `food_scraps` | Food scraps & coffee grounds / Restos de comida y café | `compost` | Frutas, verduras, carne, huesos, cáscaras y restos de café van al verde. (`sfenvironment.org/sfrecycles`) |
| `lined_coffee_cup` | Standard lined paper coffee cup / Vaso de café con recubrimiento plástico | `trash` | Vasos de papel con recubrimiento plástico no certificados compostables van al negro (solo los certificados BPI van al verde). (`sfenvironment.org/sfrecycles`) |
| `loose_plastic_bag` | Loose plastic bag / Bolsa plástica suelta | `trash` *(o advertencia especial)* | **Nunca suelta en el azul** (atasca máquinas de Recology). En SF solo se reciclan si están limpias y anudadas dentro de otra bolsa, o en punto de tienda; sucias/sueltas no van al azul. *(Opción aún más segura: usar `dirty_plastic_film` → `trash` para regla 100% inequívoca y mencionar la regla de bolsa anudada en `conditionNotes`!)* |

> **Regla de seguridad para `batteries` (pilas/baterías):** Nunca asignar a un contenedor estándar (`recycling`/`compost`/`trash`); en SF son peligro de incendio y requieren manejo especial (bolsa transparente *encima* del contenedor negro o punto de recolección). Se mantiene fuera de destinos estándar o con estado explícito `special_handling` / abstención segura.

---

## 5. Diseño UX/UI en SmartBin Calm OS (Sección Funcional `Pulse`)

### 5.1 Integración en el Shell Actual (Sin romper Calm OS)
Respetando la limpieza editorial de `apps/web/src/styles/smartbin-calm.css`:
1. **Navegación de 3 pestañas primarias** (`PrimaryTabId = 'capture' | 'pulse' | 'review'`):
   - **Sort & Capture** (`Camera`) — Flujo principal en el contenedor.
   - **Pulse & Rewards** (`Flame` / `Award`) — **Nueva sección funcional completa.**
   - **Supervisor Review** (`ClipboardCheck`) — Evidencia y cierre de acciones correctivas.
   - Se actualiza consistentemente en `TopBar.tsx`, `SidebarNav.tsx`, `BottomActionBar.tsx` y `App.tsx`.
2. **Micro-superficie en `TopBar.tsx` (siempre visible, no invasiva):**
   - Un pill compacto clickeable (`data-testid="topbar-pulse-pill"`) que muestra `🔥 4 · Lv 2 · 85 🪙` y al tocarlo navega directo a la pestaña `Pulse & Rewards`.
3. **Micro-loop en `SmartBinCaptureView.tsx` (donde ocurre el cambio de conducta):**
   - Cuando `sortingResult.kind === 'guided'` y `comparison === 'move'` (¡el usuario evitó contaminar!): aparece el botón destacado **"I moved it to the right bin (+30 XP · +15 🪙)"**.
   - Cuando `comparison === 'correct'`: botón discreto **"Sorted into right bin (+15 XP · +8 🪙)"**.
   - Cuando el escaneo de cámara (`latestVision`) detecta `is_wrong_bin === true`: botón **"Fixed & moved to recommended bin (+35 XP · +20 🪙)"**.
   - Al confirmar, aparece un **XP Toast sutil** (3.5s, `aria-live="polite"`, respeta `prefers-reduced-motion`) y actualiza instantáneamente el pill del `TopBar` y el estado de `Pulse`.

### 5.2 Anatomía de la Nueva Vista `SmartBinPulseView.tsx`

Layout responsivo (`390×844` mobile y `1440×900` desktop) organizado en **4 tarjetas claras con progressive disclosure** (sub-tabs internos: **`Overview & Quests`** · **`Block League`** · **`Badges & Shop`** para no saturar en móvil):

1. **Bloque Hero — Oura-Style Bin Health Ring + Compañero `Bino` + Barra de Nivel:**
   - Anillo SVG radial de **0–100** con los 3 sub-indicadores (*Accuracy*, *Consistency*, *Resolution*).
   - **Racha Limpia (`🔥 X days`)** + indicador de **Streak Shields (`🛡️ X`)** + barra de progreso de **XP hacia el siguiente nivel** + saldo actual de **EcoCoins (`🪙`)**.
   - **Tarjeta SF Audit Shield & ROI:** Muestra estado del sitio activo (`SF Audit Safe · <10% Recycling / <5% Compost`) y exposición a multa evitada (**hasta \$1,000/día + 24 meses ZWF**).
2. **Bloque Misiones Activas (Diaria + Colectiva de Cuadra):**
   - **Misión Diaria Personal** (ej. *"Prevent 1 sorting mistake or confirm 2 clean items today"* → barra `1/2` + botón `Claim +40 XP · +30 🪙` al completar).
   - **Meta Colectiva de la Cuadra** (ej. *"SoMa · Howard & Bryant Block Goal: 38/50 verified clean sorts this week"* — sube en vivo con cada acción tuya!).
3. **Sub-vista `Block League` (Liga Hiperlocal de Cuadra / Edificio):**
   - Usa tu ubicación GPS detectada (`DetectedLocationContext`) o el sitio activo (`450 Howard St · Bayfront Cafe`, `SoMa Test Kitchen`, vecinos de *Bryant St*).
   - Toggle limpio: **`My Block (SF)`** vs **`My Team / Site`**.
   - **Banner de Norma Injuntiva** arriba de la lista (evita efecto boomerang): *"You're in the Top 20% on Howard St ✨ — Keeping SF contamination below 10%."*
   - Lista ordenada por **Clean Accuracy % + Streak + XP semanal** (mostrando marcos y títulos equipados de la tienda!).
   - Etiqueta honesta `Pilot Benchmark` en entradas sintéticas vecinales y etiqueta `Verified Live` en el usuario y sitios reales de Base44.
4. **Sub-vista `Badges & Shop` (Tienda Virtual Funcional + Medallas):**
   - **Vitrina de Badges (10 medallas de SF):** Desbloqueadas a color con fecha; bloqueadas en estado translúcido con barra de progreso exacto (ej. `1/3 photos`).
   - **SmartBin Shop:**
     - Filtros rápidos: `All` · `Boosts & Shields` · `App Skins` · `Mascot` · `Frames & Titles` · `Local Perks`.
     - Cada ítem tiene botón **`Unlock (40 🪙)`** (valida saldo, deduce EcoCoins, registra en ledger) y una vez desbloqueado cambia a **`Equip`** / **`Equipped ✓`**.
     - Al pulsar **`Equip`** en un **App Skin**, `document.documentElement.dataset.skin` cambia **en tiempo real** toda la app con efecto inmediato!

---

## 6. Arquitectura Técnica Completa (Base44 Backend + React Frontend)

Diseñada para integrarse **100% con los patrones existentes de SmartBin** (`vw_id`, admin-only RLS, `resolveAuthenticatedSession`, `conditionalUpdateVersioned`, `base44.asServiceRole`, `sync-shared.mjs` sin drift).

### 6.1 Nuevas Entidades Base44 (2 nuevas + 8 existentes = 10 entidades)

#### A. `base44/entities/gamification-profile.jsonc`
Estado persistente por `(org_id, user_id)` con concurrencia optimista (`expected_version`):
- **Campos principales:**
  - `vw_id` (uuid), `org_id` (uuid), `user_id` (uuid), `display_name` (string)
  - `xp_total` (integer, default `0`), `level` (integer, default `1`)
  - `eco_coins_balance` (integer, default `25` — *seed welcome bonus* para que un usuario nuevo sienta progreso inmediato, *Endowed Progress Effect*!)
  - `eco_coins_lifetime` (integer, default `25`)
  - `current_streak_days` (integer, default `0`), `best_streak_days` (integer, default `0`)
  - `last_clean_civil_date` (string `YYYY-MM-DD`, nullable)
  - `streak_shields_count` (integer, default `1` — 1 escudo inicial de bienvenida)
  - `double_xp_until_utc` (string `date-time`, nullable)
  - `active_skin_id` (string, default `'skin_calm_alabaster'`)
  - `active_mascot_id` (string, default `'mascot_classic'`)
  - `active_frame_id` (string, nullable)
  - `active_title_id` (string, nullable)
  - `unlocked_item_ids` (array de strings, default `['skin_calm_alabaster', 'mascot_classic']`)
  - `earned_badge_ids` (array de strings, default `[]`)
  - `mistakes_prevented_count` (integer, default `0`)
  - `clean_sorts_count` (integer, default `0`)
  - `clean_photos_count` (integer, default `0`)
  - `actions_closed_count` (integer, default `0`)
  - `weekly_xp` (integer, default `0`), `weekly_iso_week` (string, ej. `'2026-W49'`)
  - `expected_version` (integer, default `1`), `created_at`, `updated_at`
- **RLS:** Admin-only (`{ "user_condition": { "role": "admin" } }`), igual que las 8 entidades actuales; todo acceso pasa por `resolveAuthenticatedSession` antes de `base44.asServiceRole`.

#### B. `base44/entities/gamification-event-ledger.jsonc` (**Append-Only Audit Ledger**)
Registro inmutable de cada ganancia de XP/EcoCoins y cada compra en tienda:
- **Campos principales:**
  - `vw_id` (uuid), `org_id` (uuid), `user_id` (uuid), `site_id` (uuid, nullable)
  - `idempotency_key` (string — único lógico por `(org_id, user_id, idempotency_key)`)
  - `event_type` (enum: `mistake_prevented`, `clean_sort_verified`, `vision_scan_verified`, `clean_photo_confirmed`, `corrective_action_closed`, `daily_quest_claimed`, `streak_milestone`, `block_quest_bonus`, `shop_purchase`, `streak_shield_consumed`)
  - `xp_delta` (integer), `coins_delta` (integer)
  - `item_id` (string, nullable — artículo de reciclaje o ítem de tienda)
  - `source_ref_id` (string, nullable — `BinPhotoEvidence.vw_id`, `CorrectiveAction.vw_id`, etc.)
  - `civil_date` (string `YYYY-MM-DD`, timezone `America/Los_Angeles`)
  - `metadata` (object)
  - `created_at` (date-time)
- **RLS:** `create`/`read` admin-only, **`update: false`, `delete: false`** (inmutable, igual que `EvidenceCorrectionLog`).

### 6.2 Nueva Función Base44: `base44/functions/vw-gamification/`
Estructura estándar: `entry.ts`, `handler.ts`, `runtime.ts` (reutilizando `resolveAuthenticatedSession`, `conditionalUpdateVersioned`, `filterAllByQuery`, `utcIsoToLocalCivilDate`).

#### Acciones del endpoint `vw-gamification`:
1. **`action: 'get_pulse_summary'`** (`{ site_id }`)
   - Resuelve o inicializa automáticamente el `GamificationProfile` del usuario autenticado.
   - Consulta `Site`, `BinPhotoEvidence`, `CorrectiveAction` del sitio y `GamificationEventLedger` del usuario (últimos 30 días).
   - Evalúa expiración/consumo automático de `Streak Shield` si el usuario saltó exactamente 1 día civil.
   - Calcula **Bin Health Score (0–100)** + sub-métricas + estado **SF Audit Shield & ROI**.
   - Construye **Misión Diaria**, **Meta Colectiva de Cuadra** y **Liga de Cuadra / Equipo** (combinando perfiles/sitios reales de la org + benchmark transparente de vecinos de SF).
   - Devuelve `{ profile, site_health, roi_summary, daily_quest, block_quest, leaderboard, badges, shop_catalog, recent_events }`.

2. **`action: 'record_verified_action'`** (`{ site_id, event_type, item_id?, source_ref_id?, idempotency_key, metadata? }`)
   - Valida acceso al sitio (`hasSiteAccess`).
   - **Idempotencia:** Si ya existe `GamificationEventLedger` con `(org_id, user_id, idempotency_key)`, devuelve `200 { idempotent_replay: true, profile, award: null }`.
   - **Anti-spam / Anti-gaming:** Cuenta eventos de hoy (`civil_date`) para ese `event_type` y verifica:
     - Tope diario (`mistake_prevented <= 5`, `clean_sort_verified <= 6`, `vision_scan_verified <= 5`).
     - Cooldown de 60s para el mismo `(site_id, item_id)`.
     - Si excede el tope: devuelve `200 { capped: true, reason: 'Daily verified XP cap reached — your sort still counts for site accuracy!', profile }`.
   - Calcula `xp_delta` (aplicando `2×` si `double_xp_until_utc > now`) y `coins_delta`.
   - Actualiza racha (`current_streak_days`, `best_streak_days`, `last_clean_civil_date`) y dispara bonus automático si cruza hito (3/7/14/30 días).
   - Evalúa nuevos badges desbloqueados.
   - Escribe en `GamificationEventLedger` y actualiza `GamificationProfile` con `conditionalUpdateVersioned`.
   - Devuelve `200 { award: { xp_delta, coins_delta, new_level_up, newly_unlocked_badges, streak_updated }, profile }`.

3. **`action: 'claim_daily_quest'`** (`{ site_id }`)
   - Verifica en el ledger del `civil_date` actual que se cumplió la condición de la misión diaria (ej. `>= 2` acciones verificadas o `>= 1` `mistake_prevented`).
   - Usa `idempotency_key = "daily_quest:" + civil_date`.
   - Otorga `+40 XP / +30 EcoCoins`.

4. **`action: 'purchase_shop_item'`** (`{ item_id, expected_version, idempotency_key }`)
   - Verifica el ítem en el catálogo server-side (el cliente **nunca** envía el precio!).
   - Verifica que `eco_coins_balance >= item.cost` (si no, `400 VW_INSUFFICIENT_COINS`).
   - Verifica que no esté ya comprado (salvo consumibles como `util_streak_shield` máx. 2, o `util_double_xp`).
   - Actualiza `GamificationProfile` con `conditionalUpdateVersioned` (deduce solo `eco_coins_balance`; **`xp_total` permanece intacto**).
   - Si es cosmético, puede opcionalmente equiparlo o dejarlo listo en `unlocked_item_ids`.
   - Inserta registro negativo (`coins_delta: -item.cost`) en `GamificationEventLedger`.

5. **`action: 'equip_cosmetic'`** (`{ slot: 'skin' | 'mascot' | 'frame' | 'title', item_id: string | null, expected_version }`)
   - Valida que `item_id` esté en `profile.unlocked_item_ids` (o sea `null` para desequipar marco/título).
   - Persiste en `GamificationProfile` con `conditionalUpdateVersioned`.

### 6.3 Hooks Automáticos en Funciones Existentes (Cero Fricción)
Para que los puntos estén ligados a evidencia real del servidor (imposibles de falsificar desde DevTools):
- **`base44/functions/vw-evidence/handler.ts` (`confirm_evidence`):**
  - Al confirmar una foto con `confirmation_status === 'confirmed'` y `quality_status === 'ok'` y etiquetas compatibles con el flujo del contenedor (sin contaminación cruzada), invoca internamente el helper `awardServerGamificationEvent(...)` con `event_type: 'clean_photo_confirmed'`, `idempotency_key: "ev_confirm:" + evidenceId` (`+40 XP / +25 🪙`).
- **`base44/functions/vw-rsco-deposits/handler.ts` (`close_corrective_action`):**
  - Tras cerrar exitosamente una acción correctiva con foto de seguimiento verificada, otorga automáticamente `corrective_action_closed` con `idempotency_key: "ca_close:" + actionId` (`+60 XP / +35 🪙`).
- **`base44/functions/vw-auth-health/handler.ts` (`health_ready`):**
  - Añade verificación de lectura rápida de `GamificationProfile` y `GamificationEventLedger`.

### 6.4 Mapa Exacto de Archivos a Crear / Modificar

| Acción | Archivo | Responsabilidad |
| :--- | :--- | :--- |
| **CREAR** | `base44/entities/gamification-profile.jsonc` | Esquema entidad de perfil XP, EcoCoins, racha, inventario y cosméticos equipados. |
| **CREAR** | `base44/entities/gamification-event-ledger.jsonc` | Ledger inmutable (append-only) de eventos de gamificación y compras. |
| **CREAR** | `base44/functions/vw-gamification/entry.ts` | Entrypoint Deno estándar Base44. |
| **CREAR** | `base44/functions/vw-gamification/handler.ts` | Lógica de `get_pulse_summary`, `record_verified_action`, `claim_daily_quest`, `purchase_shop_item`, `equip_cosmetic`. |
| **CREAR** | `base44/functions/vw-gamification/runtime.ts` | Helpers compartidos + catálogo server-side + cálculo determinista de score, niveles y liga. |
| **EDITAR** | `base44/functions/vw-evidence/handler.ts` | Auto-otorgar `clean_photo_confirmed` al confirmar foto limpia `ok`. |
| **EDITAR** | `base44/functions/vw-rsco-deposits/handler.ts` | Auto-otorgar `corrective_action_closed` al cerrar acción correctiva verificada. |
| **CREAR** | `apps/web/src/utils/gamification.ts` | Tipos DTO, catálogo espejo, cálculo puro de nivel/score, helpers de formato y caché offline segura por `(org_id, user_id)`. |
| **CREAR** | `apps/web/src/utils/skin.ts` | Hook `useAppSkin()` que aplica `document.documentElement.dataset.skin` (idéntico al patrón de `utils/theme.ts`). |
| **CREAR** | `apps/web/src/components/BinMascot.tsx` | Compañero SVG `Bino` con variantes de skin (`classic`, `fog_beanie`, `chef_hat`, `gold_crown`) y estados emocionales (`happy`, `alert`, `celebrate`). |
| **CREAR** | `apps/web/src/components/BinHealthRing.tsx` | Anillo radial estilo Oura Ring (0–100) con desglose de 3 pilares y accesibilidad ARIA. |
| **CREAR** | `apps/web/src/views/SmartBinPulseView.tsx` | Vista completa de **Pulse & Rewards**: Oura Ring, ROI SF, Quests, Block League, Badges y SmartBin Shop funcional. |
| **EDITAR** | `apps/web/src/utils/sortGuidance.ts` | Ampliar catálogo determinista SF de 2 a 6–7 artículos oficiales de SF Environment. |
| **EDITAR** | `apps/web/src/views/SmartBinCaptureView.tsx` | Botón **"I moved it to the right bin (+30 XP)"** en `move`/`is_wrong_bin`, confirmación de acierto `+15 XP` y XP Toast en vivo. |
| **EDITAR** | `apps/web/src/api/client.ts` | Métodos tipados: `getPulseSummary`, `recordGamificationAction`, `claimDailyQuest`, `purchaseShopItem`, `equipCosmetic`. |
| **EDITAR** | `apps/web/src/components/TopBar.tsx` | Ampliar `PrimaryTabId = 'capture' | 'pulse' | 'review'` + pill compacto `🔥 Streak · Lv · 🪙`. |
| **EDITAR** | `apps/web/src/components/SidebarNav.tsx` | Añadir ítem `Pulse & Rewards` con badge de misión reclamable / racha. |
| **EDITAR** | `apps/web/src/components/BottomActionBar.tsx` | Añadir 3er tab móvil `Pulse` (respetando área táctil >= 44px). |
| **EDITAR** | `apps/web/src/App.tsx` | Estado compartido de `pulseSummary`, aplicación de `active_skin_id`, montaje de `SmartBinPulseView` y refresco al confirmar evidencia/captura. |
| **EDITAR** | `apps/web/src/styles/smartbin-calm.css` | Añadir bloque `[data-skin="..."]` (4 skins desbloqueables con contraste WCAG AA en light y dark) + estilos de `BinHealthRing`, `Block League` y `SmartBin Shop`. |
| **CREAR** | `apps/web/test/gamification.test.ts` | Pruebas unitarias de economía dual, curva de niveles, anti-gaming, streak shield y skins. |
| **EDITAR** | `base44/test/smartbinHandlers.test.ts` | Tests de servidor: idempotencia, tope diario, saldo insuficiente, compra sin restar XP, equipar cosmético no comprado → `403`. |

---

## 7. Fases de Ejecución (Hackathon Hoy vs. Escala Post-Hackathon)

### Fase 1 · MVP 100% Funcional para ITCHATHON (Estimado: 30–35 min)
Prioridad absoluta para llegar holgado antes de las **4:30 PM**:
1. **Paso 1 (8 min) — Backend Base44:** Crear `gamification-profile.jsonc`, `gamification-event-ledger.jsonc` y `vw-gamification/{entry,handler,runtime}.ts` + hooks en `vw-evidence` y `vw-rsco-deposits` + métodos en `apps/web/src/api/client.ts`.
2. **Paso 2 (5 min) — Reglas SF + Utilidades:** Ampliar `sortGuidance.ts` a 6 artículos oficiales de SF Environment + crear `utils/gamification.ts` y `utils/skin.ts` + CSS `[data-skin]` en `smartbin-calm.css`.
3. **Paso 3 (12 min) — UI Funcional (`SmartBinPulseView` + Loops en `Capture` y `TopBar`):**
   - `BinHealthRing.tsx` + `BinMascot.tsx` + `SmartBinPulseView.tsx` (Hero Oura + SF Fine Risk ROI + Quests + Block League con GPS + Badges + Shop con compra y equipamiento de Skins en vivo).
   - CTA *"I moved it to the right bin (+30 XP · +15 🪙)"* y toast de recompensa en `SmartBinCaptureView.tsx`.
   - 3er tab `Pulse & Rewards` en `TopBar`, `SidebarNav`, `BottomActionBar` y `App.tsx`.
4. **Paso 4 (5–8 min) — Verificación y Deploy:**
   - Tests Vitest (`gamification.test.ts`, `smartBinViews.test.tsx`, `smartbinHandlers.test.ts`) + `deno check` + `pnpm build`.
   - `npx --no base44 deploy --yes --build` + `node base44/scripts/seed-smartbin.mjs` + `node base44/scripts/verify-smartbin-backend.mjs`.
   - `git commit` y `git push origin main`.

### Fase 2 · Post-Hackathon / Piloto Real SF y Aceleradora Base44
1. **Ligas semanales automatizadas (Base44 Scheduled Workflow):** Cron cada domingo 23:59 `America/Los_Angeles` que cierra la semana ISO, promueve Top 3 de cuadra, asigna `badge_block_top3` y resetea `weekly_xp` (preservando `xp_total`).
2. **Perks reales con QR para comercios locales:** Códigos de canje de un solo uso firmados por el servidor para cafés/edificios piloto en SoMa/Bryant St.
3. **Multi-ciudad escalable con Apify:** Scraper automatizado de guías oficiales de reciclaje por código postal (SF, Oakland, NYC, Seattle) con versionado humano antes de publicar reglas.
4. **Métricas de impacto real (telemetría de producto):** Retención D1/D7/D30, tasa de *Mistakes Prevented* por usuario/semana y correlación con reducción real de contaminación en inspecciones del sitio.

---

## 8. Plan de Pruebas y Criterios de Aceptación (Definition of Done)

El módulo **SmartBin Pulse** se considera terminado solo cuando pasen todas estas verificaciones:

1. **Integridad Económica y Anti-Gaming (Backend Unit + Live):**
   - [ ] Reenviar `record_verified_action` con el mismo `idempotency_key` devuelve `idempotent_replay: true` y **0 XP/Coins adicionales**.
   - [ ] Intentar más de 5 `mistake_prevented` el mismo día civil activa `capped: true` sin otorgar XP infinito.
   - [ ] Comprar un ítem en `SmartBin Shop` deduce `eco_coins_balance`, registra fila inmutable en `GamificationEventLedger` y **nunca modifica `xp_total` ni `level`**.
   - [ ] Intentar comprar sin saldo suficiente devuelve `400 VW_INSUFFICIENT_COINS`.
   - [ ] Intentar equipar un skin que no está en `unlocked_item_ids` devuelve `403 VW_FORBIDDEN`.
   - [ ] Confirmar una foto limpia (`confirm_evidence`) o cerrar una acción correctiva (`close_corrective_action`) acredita XP/Coins automáticamente en servidor.
2. **Racha y Escudo (Streak + Shield):**
   - [ ] Actividad en días consecutivos incrementa `current_streak_days`.
   - [ ] Saltar exactamente 1 día teniendo `streak_shields_count >= 1` consume 1 escudo y preserva la racha (sin reiniciarla a 0).
3. **UX/UI, Accesibilidad y Skins:**
   - [ ] Comprar y equipar `skin_golden_gate` o `skin_sf_eucalyptus` actualiza `document.documentElement.dataset.skin` inmediatamente, persiste al recargar la página y mantiene contraste WCAG AA en modo claro y oscuro.
   - [ ] Sin desbordamiento horizontal en móvil (`390×844`) ni desktop (`1440×900`), 0 errores de consola.
   - [ ] Todas las entradas sintéticas de la Liga de Cuadra llevan etiqueta explícita `Pilot Benchmark`.
4. **Build y Despliegue Base44:**
   - [ ] `deno check` sin errores en las 6 funciones Base44 (`vw-gamification` incluida).
   - [ ] `pnpm build` y tests Vitest 100% en verde.
   - [ ] Desplegado en Base44 (`6b1481aa4d8b5efc5e182162`) y sincronizado en `github.com/armando-token/smartbin`.

---

## 9. Guion Sugerido de Demo Video (< 2 minutos) Integrando SmartBin Pulse

- **0:00–0:20 · El Problema (Criterio 1):** *"Recology SF catches 10,700 contamination events a year, yet 97% never reach the person at the bin. In SF, one failing audit (>10% recycling or >5% compost contamination) triggers 24 months of Zero Waste Facilitator and up to \$1,000/day in fines."*
- **0:20–0:55 · Cambio de Conducta en Vivo (Criterio 1 + 2):** Mostrar SmartBin en teléfono/desktop en `Bayfront Cafe · SF` (GPS detectado). Seleccionar o escanear con cámara/voz una **caja de pizza grasosa** yendo al azul → SmartBin interviene con regla oficial de SF Environment (*"Move to Green Compost"*) → usuario pulsa **"I moved it to the right bin"** → **¡+30 XP · +15 EcoCoins · Pizza Box Pro unlocked!**
- **0:55–1:25 · SmartBin Pulse ("Oura Ring + Duolingo del Reciclaje"):** Abrir la pestaña **Pulse & Rewards** → mostrar el **Bin Health Ring (0–100)**, **SF Audit Shield (`\$0 fine risk`)**, **Clean Streak + Streak Shield**, **Block League en Howard & Bryant St**, y comprar + equipar en vivo la skin **Golden Gate Terracotta** (la interfaz cambia de look en tiempo real!).
- **1:25–1:40 · Qué existía antes vs. hoy + Base44 + ROI (Criterio 3):** Explicar transparentemente la base previa (VeriWaste OS) vs. lo construido hoy sobre Base44 (guía SF, Live Voice/Vision, Calm OS, SmartBin Pulse) y el precio/ROI claro (ej. **\$29–\$49/mes por local** frente a evitar una sola multa de **\$1,000/día** o un aumento de tarifa de Recology).
- **1:40–1:55 · Tracción / Cliente (Criterio 4 — 10 pts):** Mostrar la visita / foto de contenedores / conversación real con un restaurante o café de **Bryant St / SoMa** y su reacción o compromiso de piloto.
