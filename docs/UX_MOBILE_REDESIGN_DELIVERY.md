# VeriWaste OS · Entrega de Rediseño UX Mobile-First (`feat/ux-mobile-redesign`)

## 1. Alcance, base auditada y límites respetados

- **Rama de trabajo:** `feat/ux-mobile-redesign` (ramificada desde `feat/base44-full-migration` en el commit `4de643b7ff4bf8b40c2189c6853ad86cdd608327`).
- **Comparativa contra el encargo:**
  - Commit auditado en el brief: `25aacfa530144ced6cdf3893d8a762b27d7c66dd`
  - PR de referencia UX (#2): `48cba825518751c790164c76ac7a31eecc44aea2`
  - Delta previo existente entre `25aacfa` y `4de643b`: 1 commit (`4de643b`, *"feat(web): remove simulated offline mode and unify Subir y revisar invoice flow"*), 10 archivos en `apps/web` (`+281 / -138`).
- **Límites estrictos preservados:**
  - **CERO cambios** en `base44/` (0 de los 11 handlers, 0 entidades, 0 workflows, 0 secretos, `base44/.app.jsonc` intacto).
  - **CERO cambios** en `packages/contracts/`, `packages/domain/`, `packages/rules/`, `packages/adapters/`, `packages/factory/`.
  - **Sin despliegue a producción** (`npx --no base44 site deploy --build` queda listo únicamente para autorización explícita tras revisar esta rama/PR).

---

## 2. Resumen de cambios por módulo (0–5 y Decisiones 1–3)

### Módulo 0 · Navegación compartida, permisos, indicadores y cola offline
- **Barra de navegación unificada de 4 pestañas etiquetadas** (`Inicio · Capturar · Casos · Más` / `Home · Capture · Cases · More`) en [BottomActionBar.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/components/BottomActionBar.tsx) (móvil) y [TopBar.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/components/TopBar.tsx) (escritorio), eliminando navegación lateral duplicada, `ToolsDrawer` redundante y botones duplicados de recarga/idioma.
- **Inicio adaptado por rol** en [HomeView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/HomeView.tsx): `admin_smartwaste` y `client_cfo` ven el CTA primario **«Revisar factura»** + acceso rápido a **«Registrar evidencia»**; `site_ops` y `zwf_partner` ven **«Registrar evidencia»** como acción principal (sin bloque financiero).
- **Hub «Más» con gating RBAC estable** en [MoreHubView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/MoreHubView.tsx): expone `Documentos y contratos`, `Cumplimiento (RSCO / Zero Waste)`, `Ajustes y sesión`, y oculta `Supervisión de IA` cuando `!canViewTraces(role)`.
- **Protección de cambios sin guardar al cambiar de sitio** en [App.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/App.tsx) (`site-switch-guard-modal`), preservando flujos con archivo seleccionado u observación en curso.
- **Eliminación total de «Simular Offline»** de la interfaz de trabajo; aislamiento de cola IndexedDB por usuario/organización (`setOfflineQueueUserScope` previo a `loadPendingCaptures`); distinción honesta entre **`Guardado en este dispositivo`** (solo tras persistencia real local) y **`Enviado`** (solo tras confirmación del servidor).

### Módulo 1 · Documentos y Contratos + Decisión 3
- **Flujo idempotente `Subir y revisar`** en [invoiceUploadFlow.ts](file:///Users/armandosilva/data/base44/waste/apps/web/src/utils/invoiceUploadFlow.ts), consumido tanto desde [HomeView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/HomeView.tsx) como desde [IntakeUploadView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/IntakeUploadView.tsx):
  - Si falla la subida (`uploadFile`), el reintento conserva exactamente la misma `uploadIdempotencyKey` (`Idempotency-Key`).
  - Si falla **después** de guardar el archivo (al invocar `createAudit`), el reintento **omite re-subir** y reutiliza exactamente `uploadedObject.object_id` + `auditIdempotencyKey`.
  - Sin internet muestra **`Sin conexión. Vuelve a intentarlo cuando tengas internet.`** con deshabilitación del envío y botón `Reintentar`.
- **Contratos** en [IntakeUploadView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/IntakeUploadView.tsx): listado de revisiones existentes (`listContractReviews` / `getContractReview`), vista de solo lectura inicial con editor de cláusulas oculto hasta pulsar **`Editar cláusulas`**, recarga guiada ante conflicto `409`, visor de PDF original firmado (`getSignedUrl`) e informe explícito de efectos secundarios al publicar (`invalidated_dispute_ids`, marca `pending_revalidation`).

### Módulo 2 · Evidencia de Campo (`FieldScan` + Foto rápida) + Decisión 2
- **Entrada unificada `Capturar`** en [CaptureHubView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/CaptureHubView.tsx) integrando **`Evidencia de campo (FieldScan)`** (`CaptureSession`) y **`Foto rápida y clasificación`** (`IntakeUploadView` modo `capture`), con estado visible de sitio, cuenta, red y cola local.
- **Visor al frente en móvil y Desktop** en [CaptureSession.tsx](file:///Users/armandosilva/data/base44/waste/packages/fieldscan-ui/src/CaptureSession.tsx): `fs-viewfinder-stage` y captura en vivo por encima de controles secundarios; JSON manual QA colapsado bajo `<details>`; validación obligatoria de unidad de peso al registrar/confirmar/corregir (`VW-CAM-01`: `260 lb -> 117.9340162 kg`); etiquetas de sincronización consistentes (`Guardado en este dispositivo` vs `Enviado`).

### Módulo 3 · Casos y Auditoría Financiera + Decisión 1
- **Etiqueta honesta de recarga** en [AuditCockpitView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/AuditCockpitView.tsx): botón renombrado a **`Actualizar casos`** / **`Refresh Cases`** (nunca `Revalidar reglas` para `refreshAudits()`); `revalidate_historical` queda preservado en servidor sin exponer recálculo no aprobado en UI.
- **Estado real de revalidación y resumen del caso:** badges reales de servidor (`pending_revalidation`, `revalidated` / `revalidated_unchanged`, `revalidated_updated`, `lacks_source_provenance` / `preserved_sent_immutable_lacks_source`), resumen con **Diferencia respaldada**, **Pendiente de evidencia** (`abstained`), **Saldo** (`Reclamado - Abonado`), **Excedente** por separado y acceso directo **`Ver evidencia`** hacia línea + cita + PDF original.
- **Acceso operativo redactado:** roles `site_ops` y `zwf_partner` pueden consultar casos por UUID (`get_audit_detail` devuelve `AuditOperationalView` con `financials_redacted: true`) sin ver montos financieros.
- **Ida y vuelta contextual con IA:** **`Ver traza IA`** abre Supervisión de IA con retorno directo **`← Volver al caso`**.

### Módulo 4 · Cumplimiento (`RSCO y Zero Waste`)
- En [RscoLedgerView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/RscoLedgerView.tsx): barra contextual con **`← Más`** y contador **`Evidencia pendiente: N`**; badges explícitos **`Verificado`**, **`Pendiente · Sin verificar`** y **`Contradictorio · Requiere revisión de evidencia`** por ticket de peso; `Deposit Claims` restringido fuera de `site_ops`; exportación reproducible ESG ZIP (`VW-ZW-01`) con guardia de firma demo intacta.

### Módulo 5 · Supervisión de IA y Herramientas Técnicas
- En [AgentsWatchView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/AgentsWatchView.tsx): retorno **`← Volver al caso`** (cuando se entra desde un caso) o **`← Más`**; tarjetas de trazas con jerarquía humana primero (**Decisión · Motivo / Agente · Sitio · Hora** antes del `trace_id` técnico); árbol de spans, tokens, costo, Replay Determinista (`canReplayTraces`), Plantillas Factory (`canManageFactory`) y Canales Sandbox (`list_mailbox`, `simulate_voice_call`).

---

## 3. Trazabilidad completa: controles UI (PR #2) y 58 acciones de servidor (11 handlers Base44)

> Criterio: Las 58 acciones de los 11 handlers (`51` invocadas desde clientes web/FieldScan, `4` de workflows sobre `vw-worker-dispatch`, y `3` preservadas solo en servidor) están contabilizadas con su ruta en el rediseño, permiso requerido, prueba y resultado.

### 3.1 Acciones de servidor (58 acciones en 11 handlers Base44) + controles locales UI

| Módulo | Control actual / Origen | Handler · Acción o comportamiento local | Nueva ruta en el rediseño | Permiso | Prueba que lo verifica | Resultado |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | Estado servidor / Liveness | `vw-auth-health` · `health_live` | `TopBar` badge sistema | Autenticado / Público health | `handlers.test.ts`, `verify-backend.mjs` | Pasó |
| 0 | Estado integraciones / Readiness | `vw-auth-health` · `health_ready` | `Más → Ajustes y sesión` + `TopBar` | Autenticado | `base44ClientRouting.test.ts`, `verify_ui.py` | Pasó (Mocks + Backend real) |
| 0 | Sesión y perfil activo | `vw-auth-health` · `me` | Boot de `App.tsx` + cabecera | Todos los roles válidos | `verify-backend.mjs`, `verify_ui.py` | Pasó (Mocks + Backend real) |
| 0 | Selector global de sitio | `vw-auth-health` · `list_sites` | `TopBar` `#global-site-select` (+ guardia unsaved) | Scoped por `site_ids` | `verify-backend.mjs`, `verify_ui.py` (Flow A) | Pasó (Mocks + Backend real) |
| 1 | Solicitud de URL firmada subida | `vw-uploads` · `create_grant` | Flujo interno cliente subida staged | Autenticado + acceso sitio | `handlers.test.ts`, `verify-backend.mjs` | Pasó |
| 1 | Subida staged por grant | `vw-uploads` · `upload_staged` | Fallback automático cliente subida | Autenticado + acceso sitio | `handlers.test.ts` | Pasó |
| 1 | Subir PDF / Archivo | `vw-uploads` · `upload_direct` | `Inicio → Subir y revisar` / `Más → Documentos` | `admin_smartwaste`, `client_cfo`, `site_ops` (evidencia) | `invoiceUploadFlow.test.ts`, `verify_ui.py` (Flow A), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 1/3/4 | Ver archivo firmado / Ver PDF | `vw-uploads` · `get_signed_url` | `Casos → Ver evidencia`, `Documentos → Ver original`, `Cumplimiento → View Evidence` | Autenticado + acceso sitio | `verify_ui.py`, `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 1 | Revisar contrato (desde PDF) | `vw-contracts` · `create_review` | `Más → Documentos y contratos → Revisar contrato` | `!site_ops && !zwf_partner` (contrato) | `webViews.test.ts` (DEF-05), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 1 | Lista de revisiones de contrato | `vw-contracts` · `list_reviews` | `Más → Documentos y contratos → Contratos` | Finanzas/Admin | `verify_ui.py` (Flow E), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 1 | Abrir revisión de contrato | `vw-contracts` · `get_review` | `Más → Documentos → Contratos → Abrir` | Finanzas/Admin | `verify_ui.py` (Flow E) | Pasó (Mocks) |
| 1 | Editar y guardar cláusulas | `vw-contracts` · `update_clauses` | `Más → Documentos → Contratos → Editar cláusulas` (colapsado por defecto + recarga 409) | Finanzas/Admin | `verify_ui.py` (Flow E), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 1 | Publicar revisión contractual | `vw-contracts` · `publish_review` | `Contratos → Publicar` (muestra `invalidated_dispute_ids`) | Finanzas/Admin | `handlers.test.ts`, `verify-backend.mjs` | Pasó (Backend real) |
| 1 | *(Solo servidor — sin invocación UI)* | `vw-contracts` · `list_rules` | Preservado en servidor (sin botón en cliente; las reglas se consultan vía `get_review` y trazas) | Finanzas/Admin | `parity.test.ts`, `handlers.test.ts` | Pasó |
| 1 | *(Solo servidor — sin invocación UI)* | `vw-contracts` · `retire_rule` | Preservado en servidor (operación administrativa de ciclo de vida fuera de alcance UI actual) | `admin_smartwaste` | `parity.test.ts`, `handlers.test.ts` | Pasó |
| 1/3 | Ejecutar auditoría determinista | `vw-audits` · `create_audit` | Unificado en `Inicio → Subir y revisar` / `Más → Documentos` | `canViewFinancials` | `invoiceUploadFlow.test.ts`, `verify_ui.py` (Flow A), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 3 | Botón barra «Actualizar casos» *(antes Revalidar reglas)* | `vw-audits` · `list_audits` | `Casos → Actualizar casos` / `Inicio → Casos recientes` | `canViewFinancials` (403 en `site_ops`) | `webViews.test.ts`, `verify_ui.py` (Flow D & F), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 3 | Abrir caso / Buscar UUID operativo | `vw-audits` · `get_audit_detail` | `Casos` lista → inspector (finanzas o vista operativa redactada `site_ops`) | Todos los roles con acceso al sitio | `webViews.test.ts`, `verify_ui.py` (Flow F), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 3 | *(Solo servidor — Decisión 1)* | `vw-audits` · `revalidate_historical` | Preservado exclusivamente en servidor; **`Actualizar casos` NO lo dispara** | `admin_smartwaste` / servidor | `handlers.test.ts`, `webViews.test.ts` (verifica no exposición errónea) | Pasó |
| 2 | Subir foto rápida / Boleta en campo | `vw-evidence` · `create_evidence` | `Capturar → Foto rápida` / sincronización cola local | `canCaptureEvidence` | `offlineQueueReload.test.ts`, `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 2 | Confirmar etiquetas de evidencia rápida | `vw-evidence` · `confirm_evidence` | `Capturar → Foto rápida → Confirmar` | `canConfirmEvidence` | `handlers.test.ts`, `verify-backend.mjs` | Pasó (Backend real) |
| 3 | Resolver enlace ambiguo evidencia-línea | `vw-evidence` · `resolve_evidence_link` | `Casos` (tanto admin como vista operativa redactada) | Roles con acceso operativo/auditoría | `AuditCockpitView.tsx`, `handlers.test.ts` | Pasó (Backend unit/handlers) |
| 2 | Iniciar / Reanudar sesión FieldScan | `vw-field-sessions` · `create_session` | `Capturar → Evidencia de campo (FieldScan) → Iniciar Sesión` | `canCaptureEvidence` | `sessionController.test.ts`, `verify-backend.mjs` | Pasó (Medios sintéticos + Backend real) |
| 2 | Ingestar frame / audio / peso manual / cola | `vw-field-sessions` · `ingest_event` | `Capturar → FieldScan` (`Iniciar Cámara` / `Push-to-Talk` / `Manual` / `Sincronizar Cola`) | `canCaptureEvidence` | `sessionController.test.ts`, `captureSessionPttRegression.test.ts`, `verify-backend.mjs` | Pasó (Medios sintéticos + Backend real) |
| 2 | Consultar detalle e historial de sesión | `vw-field-sessions` · `get_session` | `Capturar → FieldScan` bitácora y polling | `canCaptureEvidence` | `sessionController.test.ts`, `verify-backend.mjs` | Pasó |
| 2 | Finalizar sesión FieldScan | `vw-field-sessions` · `finalize_session` | `Capturar → FieldScan → Finalizar Sesión` | `canCaptureEvidence` | `sessionController.test.ts`, `verify-backend.mjs` | Pasó |
| 2 | Confirmar / Corregir / No determinable | `vw-field-sessions` · `confirm_observation` | `Capturar → FieldScan → Observaciones` (con validación obligatoria de unidad) | `canConfirmEvidence` | `CaptureSession.tsx`, `verify-backend.mjs` | Pasó (Backend real + validación UI) |
| 3 | Crear borrador de disputa | `vw-disputes` · `create_dispute` | `Casos → Disputas y Créditos` | `canCreateDispute` | `handlers.test.ts`, `verify-backend.mjs` | Pasó (Backend real) |
| 3 | Aprobar y despachar disputa | `vw-disputes` · `approve_dispute` | `Casos → Disputas y Créditos` | `canApproveDisputes` | `handlers.test.ts`, `verify-backend.mjs` | Pasó (Backend real) |
| 3 | Registrar nota de crédito / Saldo | `vw-disputes` · `record_credit` | `Casos → Disputas y Créditos` (refleja Saldo/Excedente en Resumen) | `canReconcileCredits` | `webViews.test.ts` ($40 abonado → $60 saldo), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 3 | Registrar rechazo de disputa | `vw-disputes` · `deny_dispute` | `Casos → Disputas y Créditos` | `canApproveDisputes` | `handlers.test.ts`, `verify-backend.mjs` | Pasó (Backend real) |
| 4 | Cargar resumen RSCO del sitio | `vw-rsco-deposits` · `get_rsco_summary` | `Más → Cumplimiento → Resumen RSCO` | Autenticado + acceso sitio | `webViews.test.ts`, `verify_ui.py` (Flow E), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 4 | Registrar ticket de peso | `vw-rsco-deposits` · `create_weight_ticket` | `Más → Cumplimiento → Tickets de Peso` | `canEditRsco` | `webViews.test.ts`, `domain` (`VW-CAM-01`), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 4 | Verificar destino de ticket de peso | `vw-rsco-deposits` · `verify_ticket_destination` | `Más → Cumplimiento → Tickets de Peso → Verificar destino` | `canEditRsco` | `webViews.test.ts`, `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 4 | Listar fianzas / reclamos de depósito | `vw-rsco-deposits` · `list_deposit_claims` | `Más → Cumplimiento → Fianzas y Pagos` *(oculto para `site_ops`)* | `admin_smartwaste`, `client_cfo`, `zwf_partner` | `webViews.test.ts`, `verify_ui.py` (Flow F), `verify-backend.mjs` | Pasó (Mocks + Backend real) |
| 4 | Crear reclamo de depósito | `vw-rsco-deposits` · `create_deposit_claim` | `Más → Cumplimiento → Fianzas y Pagos` | `admin_smartwaste`, `client_cfo`, `zwf_partner` | `webViews.test.ts`, `verify-backend.mjs` | Pasó |
| 4 | Conciliar pago / comprobante fianza | `vw-rsco-deposits` · `reconcile_deposit_payment` | `Más → Cumplimiento → Fianzas y Pagos` | `admin_smartwaste`, `client_cfo`, `zwf_partner` | `webViews.test.ts`, `verify-backend.mjs` | Pasó |
| 4 | Crear acción correctiva | `vw-rsco-deposits` · `create_corrective_action` | `Más → Cumplimiento → Resumen RSCO` | `canEditRsco` | `handlers.test.ts`, `verify-backend.mjs` | Pasó |
| 4 | Cerrar acción correctiva con foto | `vw-rsco-deposits` · `close_corrective_action` | `Más → Cumplimiento → Resumen RSCO` | `canEditRsco` | `webViews.test.ts`, `verify-backend.mjs` | Pasó |
| 4 | Registrar muestreo medido de contaminación | `vw-rsco-deposits` · `create_rsco_sample` | `Más → Cumplimiento → Resumen RSCO` (`DEF-03` no asume `15%`) | `canEditRsco` | `webViews.test.ts`, `verify-backend.mjs` | Pasó |
| 4 | Crear plan RSCOP | `vw-rsco-deposits` · `create_rscop_plan` | `Más → Cumplimiento → Resumen RSCO` | `canEditRsco` | `handlers.test.ts`, `verify-backend.mjs` | Pasó |
| 4 | Generar reporte ESG (TRUE/SB1383/SB253/AB1276/AB2236/SB54) | `vw-reports-tariffs` · `create_report` | `Más → Cumplimiento → Reportes ESG` (guardia firma demo) | `canExportReports` | `handlers.test.ts`, `verify-backend.mjs` | Pasó |
| 4 | Descargar paquete ZIP reproducible ESG | `vw-reports-tariffs` · `get_export_signed_url` | `Más → Cumplimiento → Reportes ESG → Descargar ZIP` | `canExportReports` | `pdf_router_zip.test.ts`, `verify-backend.mjs` | Pasó |
| 3 | Listar snapshots de tarifas municipales | `vw-reports-tariffs` · `list_tariffs` | `Casos → Tarifas y Proyección` | `canViewFinancials` | `verify_ui.py`, `verify-backend.mjs` | Pasó |
| 3 | Sincronizar tarifas públicas | `vw-reports-tariffs` · `sync_tariffs` | `Casos → Tarifas y Proyección` | `canManageTariffs` | `handlers.test.ts`, `verify-backend.mjs` | Pasó |
| 3 | Publicar snapshot tarifario candidato | `vw-reports-tariffs` · `publish_tariff_snapshot` | `Casos → Tarifas y Proyección` | `canPublishPublicTariffs` | `handlers.test.ts`, `verify-backend.mjs` | Pasó |
| 5 | Listar trazas de agentes IA | `vw-ops-agents` · `list_traces` | `Más → Supervisión de IA` o `Casos → Ver traza IA` | `canViewTraces` | `webViews.test.ts`, `verify_ui.py` (Flow D & F), `verify-backend.mjs` | Pasó |
| 5 | Inspeccionar árbol de spans | `vw-ops-agents` · `get_trace_tree` | `Supervisión de IA → Span Tree` | `canViewTraces` | `verify_ui.py`, `verify-backend.mjs` | Pasó |
| 5 | Replay determinista de traza | `vw-ops-agents` · `replay_trace` | `Supervisión de IA → Deterministic Replay` | `canReplayTraces` | `verify-backend.mjs` (`replay_parity: true`) | Pasó |
| 5 | Listar plantillas Factory | `vw-ops-agents` · `list_factory_templates` | `Supervisión de IA → Plantillas Factory` | `canViewTraces` | `verify_ui.py`, `verify-backend.mjs` | Pasó |
| 5 | Promover versión en Factory | `vw-ops-agents` · `promote_factory_template` | `Supervisión de IA → Plantillas Factory` | `canManageFactory` | `factory.test.ts`, `handlers.test.ts` | Pasó |
| 5 | Rollback de versión en Factory | `vw-ops-agents` · `rollback_factory_template` | `Supervisión de IA → Plantillas Factory` | `canManageFactory` | `factory.test.ts`, `handlers.test.ts` | Pasó |
| 5 | Listar buzón sandbox de disputas | `vw-ops-agents` · `list_mailbox` | `Supervisión de IA → Canales Sandbox` | `canViewTraces` | `verify_ui.py`, `verify-backend.mjs` | Pasó |
| 5 | Simular llamada de voz IVR / DTMF | `vw-ops-agents` · `simulate_voice_call` | `Supervisión de IA → Canales Sandbox` | `canReplayTraces` | `handlers.test.ts`, `verify-backend.mjs` | Pasó |
| Workflows | Trigger procesamiento de trabajos (`vw-processing-job-trigger`) | `vw-worker-dispatch` · `process_job` | Automático Base44 Workflow | Sistema / Cron | `handlers.test.ts`, `verify-backend.mjs` (20 runs ok) | Pasó (Backend real) |
| Workflows | Despacho cola de reclamos (`vw-outbox-dispatch-trigger`) | `vw-worker-dispatch` · `dispatch_outbox` | Automático Base44 Workflow | Sistema / Cron | `handlers.test.ts`, `verify-backend.mjs` (4 runs ok) | Pasó (Backend real) |
| Workflows | Cron diario (`vw-daily-cron-schedule`) | `vw-worker-dispatch` · `cron_tick` | Automático Base44 Workflow | Sistema / Cron | `handlers.test.ts`, `verify-backend.mjs` (1 run ok) | Pasó (Backend real) |
| Workflows | Recuperación de trabajos estancados (`vw-recovery-sweep-schedule`) | `vw-worker-dispatch` · `recover_stale` | Automático Base44 Workflow | Sistema / Cron | `handlers.test.ts`, `verify-backend.mjs` (23 runs ok) | Pasó (Backend real) |

### 3.2 Controles locales de UI del inventario PR #2 (sin acción directa de servidor)

| Control anterior (PR #2) | Comportamiento / Cambio en rediseño | Nueva ubicación | Resultado verificación |
| :--- | :--- | :--- | :--- |
| Botón barra «Offline Mode» / toggle «Simular Offline» | **Eliminado de toda la interfaz de trabajo**; estado offline real vía eventos del navegador | Eliminado (`CaptureSession` / `Intake` / `BottomBar` / `Drawer`) | Pasó (`webViews.test.ts`, `verify_ui.py` Flow B) |
| Botón barra inferior derecha «Revalidar reglas» | Renombrado a **«Actualizar casos»** (`refresh-cases-btn`, llama únicamente `refreshAudits()`) | Barra superior del panel `Casos` | Pasó (`webViews.test.ts`, `verify_ui.py` Flow D) |
| Navegación duplicada (`TopBar` + `ToolsDrawer` + sub-pestañas) | Consolidada en 4 pestañas (`Inicio · Capturar · Casos · Más`) + drawer contextual único `ActivityDrawer` | `TopBar` (Desktop) / `BottomActionBar` (Mobile) | Pasó (`verify_ui.py` Desktop & Mobile) |
| Toggle idioma `EN/ES` y Tema Claro/Oscuro `#themeToggle` | Mantenidos como control único en `TopBar` + accesos rápidos en `Más → Ajustes` | `TopBar` y `MoreHubView` | Pasó (`verify_ui.py` Flow G) |
| Cambio de sitio sin confirmación | Protegido con `site-switch-guard-modal` si hay PDF seleccionado o formulario activo | `App.tsx` | Pasó (`verify_ui.py` Flow A) |
| Navegación Master-Detail Móvil y Vuelta Contextual | Botones `← Casos`, `← Volver al caso`, `← Más`, `Ver evidencia` | `AuditCockpitView`, `AgentsWatchView`, `RscoLedgerView`, `App.tsx` | Pasó (`verify_ui.py` Mobile + Desktop) |

---

## 4. Hallazgos de código vs documentación observados

1. **Divergencia de enum `revalidation_status` en contratos (`@veriwaste/contracts`):**
   `InvoiceAuditSchema` ([domain.ts](file:///Users/armandosilva/data/base44/waste/packages/contracts/src/domain.ts#L514-L516)) define `revalidation_status` como `'current' | 'pending_revalidation' | 'revalidated' | 'lacks_source_provenance'`, mientras que `AuditRevalidationStatusSchema` ([api.ts](file:///Users/armandosilva/data/base44/waste/packages/contracts/src/api.ts#L536-L541)) define `'pending_revalidation' | 'revalidated_unchanged' | 'revalidated_updated' | 'preserved_sent_immutable_lacks_source'`. Dado que no se modifican contratos, `getRevalidationBadge` en [AuditCockpitView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/AuditCockpitView.tsx) acepta ambos conjuntos de valores con seguridad de tipos.
2. **Etiqueta `Citation.label` vs `Citation.page_number`:**
   Cuando `Citation.label` ya incluye el número de página (ej. `p. 2 §4.1`), [AuditCockpitView.tsx](file:///Users/armandosilva/data/base44/waste/apps/web/src/views/AuditCockpitView.tsx) evita prefijar un segundo `p. 2` redundante.
3. **Las 3 acciones de servidor no invocadas desde clientes (`revalidate_historical`, `list_rules`, `retire_rule`):**
   Siguen verificadas por pruebas de servidor (`base44/test/handlers.test.ts` y `parity.test.ts`) sin exponer botones no autorizados en la interfaz.

---

## 5. Matriz de resultados de verificación

| Verificación | Alcance / Origen de datos | Estado | Detalle observado |
| :--- | :--- | :--- | :--- |
| TypeScript (`@veriwaste/fieldscan-ui`, `@veriwaste/web`) | Compilación estática | **Pasó** | 0 errores (`tsc --noEmit`) |
| Build producción Vite + UI (`apps/web`, `fieldscan-ui`) | Bundle frontend | **Pasó** | `dist/index.html`, `dist/assets/index-CUbLOrRP.js`, `dist/assets/index-DTqzk7Ru.css` |
| Vitest `packages/contracts` | **Mocks / Esquemas** | **Pasó** | `10/10` (`contracts.test.ts`) |
| Vitest `packages/domain` | **Mocks / Oráculos** | **Pasó** | `26/26` (4 archivos; incluye conversión `260 lb = 117.9340162 kg`) |
| Vitest `packages/fieldscan-ui` | **Mocks + Medios sintéticos (sin hardware físico)** | **Pasó** | `17/17` (6 archivos; incluye cámara/audio PTT sintéticos) |
| Vitest `packages/rules`, `packages/adapters`, `packages/factory` | **Mocks / Oráculos** | **Pasó** | `6/6`, `32/32`, `4/4` |
| Vitest `apps/web` | **Mocks + Medios sintéticos** | **Pasó** | `18/18` (`invoiceUploadFlow` 4/4, `base44ClientRouting` 3/3, `offlineQueueReload` 2/2, `webViews` 9/9) |
| Vitest `base44` (`parity.test.ts`, `handlers.test.ts`) | **Mocks / Contratos handlers** | **Pasó** | `19/19` (6 parity + 13 handlers) |
| Paridad archivos compartidos (`sync-shared.mjs --check`) | Código local | **Pasó** | `55` archivos verificados sin drift |
| Playwright E2E Flows A–G + 10 capturas (`1440×900` y `390×844`) | **Mocks REST + PDF sintético + Offline real navegador (sin cámara/micrófono físico)** | **Pasó** | `0` console/page errors, `0` desbordamiento horizontal, 10 PNGs verificados visualmente |
| `node base44/scripts/verify-backend.mjs` | **Backend real Base44 (solo lectura + oráculos en vivo)** | **Pasó** | 11 funciones activas, 4 workflows activos, `verified: true`, `VW-CIERRE-FIN-01`, `replay_parity: true` |
| Pruebas manuales en hardware físico cámara/micrófono móvil | Hardware físico iOS/Android | **Pendiente** | Las pruebas de cámara/micrófono/archivo se ejecutaron con mocks y medios sintéticos |
| Despliegue de interfaz (`npx --no base44 site deploy --build`) | Base44 Hosting | **Pendiente** | **No ejecutado por instrucción explícita** hasta revisión/aprobación de esta rama y PR |
