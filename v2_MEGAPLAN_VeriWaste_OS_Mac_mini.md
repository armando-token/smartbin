# Megaplan maestro de VeriWaste OS y FieldScan en Mac mini

**ITCHATHON · Edición consolidada para ejecución y auditoría local, seguida de Base44**

## 1. Una sola ruta de ejecución

**Continuar desde el VeriWaste que ya existe.** Este documento integra arquitectura, cierre de implementación, pruebas sintéticas, auditoría, preparación de GitHub y adaptación posterior a Base44. Empezar por reproducir lo que funciona y corregir los pendientes confirmados.

**Mac mini → auditoría y acta local → candidato en GitHub → implementación y pruebas en Base44.** Las correcciones y la calificación del producto se hacen contra el Mac mini. Los dispositivos acceden por HTTPS en la LAN. Los proveedores habilitados de OCR, visión y tarifas se pueden probar desde el Mac con datos sintéticos. Base44 empieza después del acta local y la verificación del candidato en GitHub. GitHub sirve de control de versiones desde el primer cambio.

[Arranque en Mac mini](#3-fase-0--reproducir-el-entorno-del-mac-mini) · [Matriz de pruebas](#9-fase-5--dataset-oráculos-métricas-y-matriz) · [Acta local](#11-fase-6--auditoría-reparación-y-acta-local) · [Entrega en GitHub](#12-fase-7--entregar-el-candidato-en-github) · [Base44](#13-fase-8--base44-después-de-la-aprobación-local)

| Fase | Trabajo | Salida que permite continuar |
|---|---|---|
| 0 · §§3–4 | Reproducir el checkout, preparar entorno sintético, TLS LAN y línea base | Arranque y smoke, dos organizaciones y URL accesible desde iPhone |
| 1 · §5 | Facturas, contratos, disputas y créditos | PDF nuevo, cláusula separada, oráculo al centavo, abstención y reapertura |
| 2 · §6 | Cámara, fotogramas, voz dentro de la app, percepción, bitácora y cola | iPhone/iPad con captura real, revisión y recuperación tras interrumpir red |
| 3 · §7 | Separación, destino, reportes y fianzas | Recepción del mismo lote, masa pendiente visible, reinspección y pago único |
| 4 · §8 | Integraciones, agentes, permisos, fábrica, operación | Ruta normal, degradación, restauración y un ciclo de corrección verificable |
| 5 · §§9–10 | Suites sintéticas y recorridos completos en el Mac | Resultados registrados por caso, perfil, dispositivo y versión |
| 6 · §11 | Auditoría, corrección, reejecución y acta local | Dos corridas reproducibles, flujos aprobados y cero defectos P0/P1 abiertos |
| 7 · §12 | Entrega del candidato en GitHub | Clon limpio, build reproducible, contrato y evidencia versionados |
| 8 · §13 | Implementar y probar en Base44 | Flujo del reto probado desde la URL publicada con evidencia y paridad |

Finanzas y captura pueden avanzar en paralelo en el Mac después de fijar la línea base. Integrar ambas con los contratos comunes. Toda prueba de la plataforma publicada pertenece a la fase 8.

**Alcance de la app.** Captura, voz del operario, avisos, revisión, expediente y seguimiento ocurren dentro de VeriWaste. WhatsApp y llamadas salientes eran opciones del diseño inicial y quedan fuera de esta entrega. Se conserva un buzón sintético para probar la entrega y los reintentos del expediente.

## 2. Alcance, línea base y prioridades

**Estado inicial.** `main` de `armando-token/waste` apunta a `c9339986553f302653ed176d70815b3e709cf9be`. El informe histórico contiene 99 PASS, 0 FAIL y 7 BLOCKED de 106 y cita el SHA `93c205d1…`. Confirmar la revisión y los cambios existentes del Mac antes de empezar. Actualizar la línea base cuando haya cambios posteriores. La presente revisión verifica documentación, código y evidencia publicada. La nueva ejecución forma parte de los pasos siguientes. [Commit de Waste](https://github.com/armando-token/waste/commit/c9339986553f302653ed176d70815b3e709cf9be) · [Informe publicado](https://github.com/armando-token/waste/blob/c933998/synthetic-audit/latest/acceptance.md)

| Insumo del proyecto | Decisión que gobierna |
|---|---|
| Tecnología Agéntica y Proyecto ITCHATHON, especialmente pp. 12–29 | VeriWaste OS, cuatro vistas, ocho entidades raíz, verificación a tres bandas, supervisión de agentes, integración con fuentes públicas, ejecución con aprobación y piloto |
| Diagnóstico SmartWaste, Industria de Residuos | Vincular los tres problemas —clasificación en origen, facturas sin auditar y metas Zero Waste— mediante evidencia por sitio, turno y servicio. El diagnóstico identifica ausencia de peso por cliente y fragmentación entre transportistas |
| ZERO to RUNNING Software Factory | Inicializar, configurar y especializar una fábrica pequeña; herramientas acotadas y operador disponible en puntos de decisión |
| The Meta Software Factory | Un coordinador, un mantenedor de plantillas y un responsable por fábrica. Versionar especializaciones, ensayarlas y poder revertirlas |
| My 2027 PLAN to Become KING of AGENTIC Engineering | Supervisar agentes, medir coste y calidad, fortalecer datos, experiencia operativa, reputación y lógica de servidor |

### Mapa del diagnóstico y resultados que se esperan

| Problema del diagnóstico | Trabajo de VeriWaste OS | Evidencia de aceptación |
|---|---|---|
| PD-01 Clasificación en origen | Guía por corriente, etiqueta confirmada, coaching por turno | Observación inicial, intervención y nueva muestra comparable |
| PD-02 Clasificación en planta | Admitir rechazos documentados de planta como evidencia externa | Documento de origen y lote identificados |
| PD-03 Enredos y baterías | Señalar material visible de atención especial al responsable | Alerta, confirmación y actuación registrada por el operador |
| PD-04 Auditoría manual | Captura rápida y plan de muestreo para el facilitador Zero Waste | Turnos cubiertos, brechas y correcciones en una misma cola |
| PD-05 Falta de verificación a tres bandas | Contrato, renglón facturado y evidencia del servicio | Resultado completo, parcial, ambiguo o contradictorio |
| PD-06 Sobrecobros y recargos | Auditoría determinista por línea y comprobación de créditos previos | Revisor reproduce importe y causa con documentos |
| PD-07 Renovación automática | Ventana contractual, calendario y borrador de aviso | Recordatorio en fecha correcta y comprobante del canal exigido |
| PD-08 Fragmentación del transporte | PDF, correo AP, APIs autorizadas, protocolo común de disputa | Mismo flujo con dos formatos de proveedor |
| PD-09 Metas Zero Waste | Línea base con destino, periodo y cobertura | Distingue capacidad de servicio, observación y masa recibida |
| PD-10 Pesaje y tratamiento | Incorporar tickets de báscula, asignaciones y destino | Indica peso medido/estimado y método de asignación |
| PD-11 Consolidación ESG | Proyecciones SB 1383, SB 253 categoría 5 y TRUE v2 | Un registro compartido, versiones y faltantes explícitos |
| PD-12 Propietario/inquilino | Permisos por sitio y reparto según contrato | Cada parte ve el alcance autorizado y puede verificar la asignación |

### Árbol de avance

Cada porcentaje cuenta cinco criterios de esta entrega, de igual valor y detallados en la tabla que sigue. Un criterio cuenta cuando consta el código o artefacto indicado y, si el criterio pide uso real, su evidencia. Los niveles de impacto son una valoración estratégica. **Alto** resuelve un problema publicado o habilita la entrega. **Medio** amplía cobertura o demuestra ingeniería. **Bajo** es optativo para esta entrega. La rúbrica del evento se confirma después del kickoff. El porcentaje de implementación y la aprobación de pruebas se reportan por separado.

- **VeriWaste y su entrega posterior a Base44**
  - **Valor para SmartWaste**
    - **80% · Alto · Facturas y créditos.** Pendiente la prueba de un PDF nuevo, con cláusula separada y recorrido de interfaz completo.
    - **60% · Alto si el reto es separación · Inspección en origen.** Pendientes una inspección con iPhone y el recorrido de corrección y reinspección.
    - **60% · Alto si el reto es Zero Waste · Peso y destino final.** Pendiente exigir y validar comprobante del lote y probar el reporte cuando faltan datos.
      - **40% · Alto en trazabilidad de obra · Fianzas.** Pendientes trazabilidad de elegibilidad, idempotencia del pago y pruebas de reintento.
  - **Capacidades de la app**
    - **40% · Alto en recorridos de campo · FieldScan móvil.** Pendientes cámara en vivo y captura automática conectadas a la pantalla, prueba de visión real y micrófono web de extremo a extremo.
    - **60% · Medio · Agentes y software factory.** Herramientas y presupuestos, revisión y trazas, y ciclo de promoción presentes. Pendientes prueba visual conectada y demostrar un cambio de software con revisión independiente.
  - **Entrega y verificación**
    - **40% · Alto · GitHub → Base44.** Hay frontend Vite y dependencias fijadas. Faltan guía de entrada, build repetible con acceso autenticado y prueba publicada.
    - **40% · Alto · Auditoría final.** Hay comandos y reporte histórico. Faltan reejecución del SHA candidato y pruebas físicas y publicadas.
  - **Ampliaciones**
    - **40% · Medio · Varios transportistas e inquilinos.** Carga y asignación existen. La prueba con dos proveedores y un inmueble compartido queda para el piloto, salvo que el enunciado la convierta en parte central.
    - **0% · Medio para el pitch · Simulación 3D.** Propuesta nueva. Puede avanzar en paralelo con el registro de eventos de la app.
    - **Fuera del alcance actual · Sin peso · WhatsApp, llamadas salientes y reemplazo de Wix.**

### Criterios de avance

| Rama | Evidencia existente que suma | Criterios que quedan abiertos |
|---|---|---|
| Facturas, 4/5 | Motor determinista con fuente y abstención; cockpit; expediente de disputa y vencimientos; conciliación de créditos | Prueba de interfaz con factura nueva y cláusula separada, desde ingreso hasta reapertura del expediente y saldo |
| Inspección, 3/5 | Registro de foto u observación; muestras que distinguen lo observado de lo medido; tareas correctivas y seguimiento | Inspección física con iPhone; comparación de dos inspecciones con cierre verificado de la acción |
| Zero Waste, 3/5 | Registro y deduplicación de tickets; libro con masas y exportación; cálculo ambiental con tratamiento verificado | Exigir evidencia vinculada para verificar una recepción; prueba integrada de cobertura incompleta y exportación coherente |
| Fianzas, 2/5 | Registro de fianza potencial; ruta que registra monto y evidencia del pago | Elegibilidad basada en tickets; idempotencia atómica y control de saldo; pruebas con reintentos concurrentes y pagos parciales |
| FieldScan, 2/5 | Sesión, eventos y revisión; cola de reenvío con casos sintéticos | Vista de cámara y fotogramas automáticos; foto real a propuesta de peso y unidad; grabación y transcripción breve dentro de la app |
| Agentes y fábrica, 3/5 | Roles y límites operativos; revisión, trazas y replay; evaluación y promoción/reversión de plantillas | Una evaluación conectada de visión por la ruta real; un cambio de software con revisión independiente y PR |
| GitHub y Base44, 2/5 | App Vite en `apps/base44`; workspace y lockfile | Punto de entrada y guía de arranque; build limpio, HTTPS y sesión segura; flujo publicado con persistencia |
| Auditoría, 2/5 | Comandos y suites sintéticas; informe y manifiesto históricos | Informe del SHA final; prueba física en Safari; prueba del recorrido publicado con comprobación de estados y permisos |
| Varios proveedores, 2/5 | Carga documental; piezas de asignación | Dos formatos calificados; asociación a sitio, cuenta e inquilino; ensayo con cargos repartidos y conciliados |
| Simulación 3D, 0/5 | Propuesta de comparación ya discutida | Escena; guion de referencia; integración con eventos; medición de ambos recorridos; ensayo de presentación |

La ausencia de un criterio suma cero para esa rama aunque su infraestructura parcial exista. Por ejemplo, que un proveedor acepte imágenes no acredita que el teléfono obtenga la imagen y el caso se guarde correctamente. Una limitación ya cubierta por otra rama puede afectar dos recorridos operativos. Los porcentajes no se promedian.

## 3. Fase 0 · Reproducir el entorno del Mac mini

1. Ubicar el repo Waste en el Mac mini y registrar ruta, SHA y cambios locales. Usar un checkout aislado para la calificación, con PostgreSQL y objetos independientes de desarrollo y piloto.
2. Confirmar macOS ARM64, Node ≥22.14.0, pnpm 10.34.9 y demás herramientas con `make doctor`. Registrar versiones, espacio y configuración. Preparar confianza HTTPS en Safari con el certificado de ensayo de `ops/local/README.md`. Confirmar que el teléfono está en la LAN y alcanza la URL.
3. Ejecutar la secuencia en el checkout sintético y guardar salida y código de cada paso. Si alguno falla, conservar evidencia y corregir. Registrar qué funciona y qué defectos se reproducen.

```bash
git rev-parse HEAD
git status --short
make doctor
pnpm install --frozen-lockfile
make bootstrap
make migrate
make seed-demo
make build
make up
make status
make smoke
```

`make bootstrap` inicializa clúster, certificados y build. `make migrate` arranca PostgreSQL si hace falta. Verificar que la instalación y el bootstrap no cambiaron el lockfile. Sembrar dos organizaciones, al menos dos sitios, roles y reloj controlado. Ejecutar las regresiones de cargos sin fuente, porcentajes inferidos de fotos y destinos inferidos por corriente. Los defectos históricos corregidos deben seguir cubiertos. [Makefile](https://github.com/armando-token/waste/blob/c933998/Makefile) · [Operación en Mac mini](https://github.com/armando-token/waste/blob/c933998/ops/local/README.md)

**Salida.** Portal HTTPS en Mac y teléfono, entorno aislado, baseline reproducible y brechas confirmadas por archivo y prueba.

### Infraestructura y presupuesto de recursos

**Arquitectura elegida.** React y TypeScript para el portal responsive, Fastify/Node para API, otro proceso Node para jobs, PostgreSQL para datos y cola, almacenamiento privado en disco para los originales, HTTPS local para cámara y sesiones. El núcleo de cálculo es TypeScript puro, independiente de React, Node, Deno y SDK comerciales. Un Mac mini aloja todos los servicios. Una caída de Internet permite seguir capturando, auditando documentos y usando fuentes ya aprobadas.

| Componente | Interfaz y responsabilidad | Comprobación |
|---|---|---|
| Proxy y portal | Un solo origen HTTPS accesible por LAN; cuatro vistas, assets locales | Safari/iPad y navegador de escritorio abren sesión, capturan y consultan |
| API | Autenticación, RLS, comandos idempotentes, streaming de archivos y DTO por rol | Toda operación produce trace_id; errores con código estable |
| Worker | Reserva trabajo, procesa por etapas, renueva lease y persiste checkpoints | Tras cerrar el proceso entre dos etapas no duplica hallazgos ni envíos |
| PostgreSQL | Esquema, permisos por fila, eventos y outbox transaccional | Dos organizaciones, pruebas con usuario normal, restauración en instancia vacía |
| Archivos privados | Originales inmutables, copia saneada para vista, hash SHA-256, manifiesto | Un usuario ajeno no puede descargar un objeto aunque conozca su ID |
| OCR y modelos | Texto PDF nativo, OCR local, modelo de extracción, visión y borradores mediante adaptadores | Cada modelo puede sustituirse por otro; el monto esperado no cambia entre proveedores |
| Apify MCP | Recuperación acotada de páginas públicas con persistencia local | Snapshot en vivo y replay sin red dan la misma regla aprobada |
| Comunicaciones | Notificaciones dentro de VeriWaste y buzón de ensayo | Estados visibles de borrador, simulación, entrega de prueba y conciliación |
| Observabilidad | Spans en base local y panel; OTLP a Phoenix/Langfuse si se habilita | Seguir una factura desde ingestión hasta revisión sin exponer texto sensible |

**Tres perfiles.** Local desconectado después de la instalación, con modelos predescargados, OCR, snapshots firmados/importados, revisión manual y buzón de ensayo. Local conectado, con Apify, OCR y visión habilitados individualmente. Piloto, con base y credenciales separadas, salida por destinatario autorizado y restricciones de privacidad del cliente. Que la aplicación sea local no obliga a mandar fotos o facturas a un proveedor externo.

**Apple Silicon.** Detectar RAM y disco reales al instalar. En un M1 de 8 GB empezar con concurrencia de inferencia uno, modelo cuantizado pequeño, una página OCR cada vez y una imagen reducida por inferencia. Ejecutar llama.cpp u Ollama nativo para evaluar Metal. Guardar el original completo. Medir tiempo frío/caliente, páginas por minuto, memoria del modelo, contexto, swap y presión de memoria con 5 PDF y 10 fotos. Con presión sostenida, descargar el modelo entre tareas, bajar resolución/contexto o pasar a revisión manual. Las opciones cloud requieren autorización del sitio. No presentar latencia inferida como benchmark del equipo.

### Mapa y operación del repositorio

| Directorio propuesto | Propietario lógico y contenido |
|---|---|
| apps/web | Intake, Audit Cockpit, Ledger, Agents Watching Agents, sesiones y formularios móviles |
| apps/api y apps/worker | Endpoints, autenticación y descargas; consumidores, leases, temporizadores y dispatch |
| packages/domain y packages/contracts | Money, unidades, calendarios, máquina de estados, DTO, JSON Schema y eventos versionados |
| packages/rules y config/rulesets | Recology SF, RSCO, contratos y marcos ESG con fuente y vigencia |
| packages/adapters | OCR, modelos, objetos locales, Apify, fuentes tarifarias, buzón de prueba y voz dentro de FieldScan |
| packages/factory | Plantillas, registro de especializaciones, catálogo y manifiestos de permisos |
| db/migrations y ops/local | Esquema, políticas RLS, proxy HTTPS, configuración de servicios macOS, respaldo y restauración |
| fixtures/synthetic y evals | Dos organizaciones, contratos, PDF, fotos autorizadas, tickets de peso, resultados esperados y pruebas de replay |

1. Fijar versiones de Node LTS, gestor de paquetes, PostgreSQL, runtime ARM64 y OCR. Registrar versión de macOS, arquitectura, RAM y espacio. Verificar checksums de pesos descargados y licencias para piloto/comercialización.

2. Crear volúmenes separados para base, originales, staging y copias. Secretos en llavero del Mac o ficheros privados. Separar bases y prefijos para demo y piloto. Configurar nombre estable, CA de confianza local y acceso del iPad en Wi-Fi.

3. Implementar **make doctor**, **make bootstrap**, **make up**, **make migrate**, **make seed-demo**, **make smoke**, **make eval**, **make replay**, **make backup** y **make restore-check**. Estos objetivos existen en el Makefile. Ejecutarlos en el orden del procedimiento de esta fase y de la auditoría. La segunda ejecución de bootstrap/seed conserva datos existentes.

4. Publicar los assets del build en el proxy, mantener Postgres y endpoints de modelo en red interna. Distinguir readiness de liveness. Si falla Apify, readiness del núcleo sigue disponible y el panel indica cuándo se obtuvo la última tarifa.

5. Supervisar worker y API con launchd o políticas equivalentes del runtime. Ensayar reinicio del Mac y documentar si FileVault exige desbloqueo para reanudar el servicio. Definir aviso local si el worker lleva más de dos intervalos sin heartbeat.

6. Configuración mínima: APP_ORIGIN, DATABASE_URL, OBJECT_ROOT, RUN_PROFILE, LOCAL_MODEL_URL, MODEL_MANIFEST, TARIFF_BUNDLE, CHANNEL_MODE, ALLOWED_PUBLIC_HOSTS, MAX_JOB_COST_USD, ORG_DAILY_BUDGET_USD y zona America/Los_Angeles. Validar al arranque; una función opcional ausente debe mostrar cómo habilitarla.

## 4. Arquitectura, datos y contratos

```mermaid
flowchart TD
    U["Web móvil FieldScan en VeriWaste local"] --> C["Captura y cola del dispositivo"]
    C --> A["API VeriWaste"]
    A --> P["PostgreSQL y almacenamiento privado"]
    P --> W["Worker y adaptadores"]
    W --> I["OCR, visión y transcripción"]
    W --> R["Reglas, conciliación y reportes"]
    R --> P
    P --> V["Bitácora, revisión y expediente"]
```

**Fuente de autoridad.** La API autentica y deriva organización, sitio, rol y operador. PostgreSQL conserva estado, revisiones, decisiones, vínculos y colas. Los objetos originales se almacenan de forma privada con hash y metadatos. Las imágenes de trabajo, recortes, transcripciones y etiquetas son derivados con referencia a su fuente. El motor de reglas calcula dinero y balance de masa con datos aceptados. Bedrock propone tipo de evidencia, texto, campos o etiquetas. Las salidas de IA nunca se registran directamente como evidencia confirmada.

**Integración web.** Compartir captura, almacenamiento local y eventos con el módulo FieldScan existente. Integrarlo y probarlo en la web VeriWaste local con HTTPS y teléfonos reales. Usar el mismo contrato en la adaptación de §13.

| Perfil | Alcance | Política de red y salida |
|---|---|---|
| `synthetic_local` | Mac mini, HTTPS en LAN, Postgres aislado, inferencia determinista con fixtures | Sin salida de prueba a terceros. Buzón y fuente pública de ensayo, avisos dentro de la app, voz física en la matriz de dispositivos |
| `synthetic_connected` | Mismas reglas, adaptadores explícitos para Bedrock, OCR y Apify desde el Mac mini | Credenciales de ensayo en servidor, destinos y presupuesto acotados. Salida humana a receptores de prueba |
| `synthetic_replay` | Reejecutar con media, snapshots, transcripciones y resultados de proveedores congelados | Cero llamadas externas y cero efectos de salida |
| `demo` | Datos, cuentas y URL independientes | Todo registro lleva origen sintético. Un aviso externo requiere receptor del equipo previamente configurado |

Definir configuración como un conjunto validado por esquema. Registrar `run_profile`, versión de modelos, configuración habilitada y límites sin incluir secretos. Conectar al proveedor únicamente por permiso explícito de perfil. Guardar tokens en backend o llavero según la instalación. Las instrucciones contenidas en PDF, audio, imágenes y páginas públicas se tratan como datos, nunca como permisos de herramienta o instrucciones para cambiar destinos.

### Segregación y cadena de custodia

| Raíz del Word | Campos/relaciones imprescindibles | Restricción |
|---|---|---|
| Organization | ID, moneda, zona, política de retención, permisos de salida | Toda fila privada tiene organización |
| Site | Organización, cuenta de proveedor, ubicación, bins, compactador, config de servicio con vigencia | Dirección y nº de cuenta por sí solos no identifican globalmente un sitio |
| ContractRule | Contrato, revisión, página, texto de cláusula, regla tipada, unidad y fechas | Publicación con cita y revisor |
| MunicipalTariffSnapshot | URL, alcance, clase de cliente, fecha de consulta y vigencia, digest fuente/parser, estado | El histórico conserva el contenido exacto aplicado |
| InvoiceAudit | Cuenta, factura, periodo, líneas, total, run_id, hallazgos y revisiones | Reanálisis crea revisión; expediente previo sigue reproducible |
| BinPhotoEvidence | Sitio, bin, corriente, fecha local/UTC, pre/post, archivo, calidad, propuesta y confirmación | Conservar origen y estado por cada etiqueta |
| DisputeAction | Hallazgos, paquete, digest, destinatario, aprobador, envío, crédito y asignaciones | Una aprobación autoriza un contenido y destinatario concretos |
| AgentTraceLog | Trace, span, padre, job, actor, herramienta, versión, latencia, tokens, costo y decisión | Sin PDFs, fotos privadas, secretos o identificadores personales en spans generales |

Tablas auxiliares: Membership, SiteGrant, PartnerGrant, StoredObject, InvoiceLine, Finding, ServiceEvent, EvidenceLink, WeightTicket, Approval, Outbox, Job, DisputeCreditAllocation, ReportExport, EmissionFactor y FrameworkRule. Usar claves foráneas compuestas (org_id,id) entre objetos privados. Importes monetarios finales en centavos enteros; tasas, volúmenes, pesos y factores en decimal exacto con unidad. Periodos con límites definidos y fecha civil local para contratos y plazos.

Únicos por organización/proveedor/cuenta/nº factura/revisión. Un hash idéntico para la misma cuenta responde con el expediente existente. Igual número y contenido distinto crea conflicto de revisión. Índices por sitio y fecha de servicio, estado y próxima ejecución de job, caso y estado de disputa. Evitar vigencias superpuestas de reglas aprobadas con idéntica prioridad. Guardar el manifiesto del cálculo para fijar versiones y método de redondeo.

**Autorización.** admin_smartwaste administra las cuentas delegadas; client_cfo revisa finanzas y aprueba; site_ops observa los bins y corrige registros propios; zwf_partner revisa evidencia y acciones de sitios asignados. Validar sesiones en servidor, cookie segura, protección CSRF y revocación. Usar RLS con USING/WITH CHECK y una credencial de aplicación sin propiedad de tablas ni bypass; fijar identidad con SET LOCAL dentro de una transacción. Filtrar campos por rol antes de devolverlos. Worker lee el alcance persistido del job; el frontend nunca declara la autoridad efectiva.

**Archivos.** Subida streaming a staging, límites de tamaño y páginas, validación por bytes, hash, renombrado atómico en el mismo volumen y publicación tras commit. Reconciliar huérfanos por antigüedad. Descargar mediante API autorizada o token corto ligado a usuario, objeto y propósito. Recortar caras/matrículas de derivados cuando proceda; GPS opcional con precisión, acceso y retención definidos. Historial de correcciones append-only con acceso restringido, ciclo de retención y procedimiento de eliminación por cliente.

### API, eventos y trabajo asíncrono

| Operación de API v1 | Contrato mínimo | Efecto |
|---|---|---|
| POST uploads | sesión, sitio, propósito, archivo, Idempotency-Key | 201 object_id o mismo resultado previo; 413 tamaño, 415 tipo |
| POST audits | object_id, sitio y revisión contractual | 202 audit_id/job_id; servidor selecciona snapshot por fecha |
| GET audits/{id} | permiso financiero | revisiones, líneas, diferencias, citas, faltantes y acciones permitidas |
| POST evidence y POST evidence/{id}/confirm | bin, fase, instante y archivo; luego revisor, etiquetas y versión esperada | Captura y corrección con nueva revisión; invalida borradores afectados |
| POST tariffs/sync | fuente registrada | Snapshot candidato, diferencia y tarea de validación |
| POST disputes y POST disputes/{id}/approve | líneas elegibles; digest más expected_version | Borrador; luego aprobación y outbox en una transacción |
| POST disputes/{id}/credits | comprobante, monto y asignaciones por línea | Conciliación parcial/total; no permite doble conteo |
| POST reports | marco, periodo, sitios, versión | Exportación, manifiesto y cobertura |
| GET traces/{id} | acceso al caso original | Árbol depurado con costo y motivo de bloqueo |

Cada evento incluye event_id, event_type, schema_version, occurred_at, org_id, aggregate_id, aggregate_version, correlation_id, causation_id y payload tipado. Eventos: InvoiceReceived, ExtractionReviewed, AuditCompleted, EvidenceConfirmed, PackageInvalidated, DisputeApproved, DeliveryUnknown, CreditReconciled. Reservar jobs con SELECT FOR UPDATE SKIP LOCKED, persistir lease y devolver conexión antes de usar la red. Reintentar transitorios con backoff, jitter y máximo; datos inválidos pasan a revisión. Deduplicar por consumidor y event_id. Revisar la posesión del lease antes del commit final. Un timeout de correo posterior al envío genera estado de entrega desconocida y reconciliación previa a cualquier reenvío.

## 5. Fase 1 · Finanzas, contrato, disputa y crédito

### Pendientes del commit actual

1. Subir una factura sintética de formato nuevo y su cláusula desde la interfaz. La procedencia debe poder abrirse desde el cálculo. Si falta la cláusula de una línea, su estado queda en revisión.
2. Mantener el oráculo de regresión de `$700` contra `$600`, con `$100` de diferencia, `$40` de crédito y `$60` pendientes. Para la factura nueva fijar un segundo oráculo en centavos mediante revisión independiente del fixture.
3. Guardar y cerrar la sesión. Volver a abrirla y cotejar matemática, roles, vínculo de evidencia y bitácora. Si la entrega externa se simula, mostrar su modo dentro del expediente.

### Motor y reglas de cálculo

**Entrada.** Conservar el PDF, su hash, la hora de recepción y el vínculo con el sitio. Intentar extracción nativa por página. Si falta texto o el orden de columnas resulta inconsistente, rasterizar solo las páginas afectadas y aplicar OCR. Enviar al extractor segmentos numerados que conserven página, coordenadas cuando existan, texto original y tokens de referencia. Cada campo devuelve valor normalizado, unidad, página, fragmento de soporte y estado. Un campo ausente se representa como null; cero significa que el documento dice cero.

Separar saldo anterior, cargo corriente, impuestos, descuentos, pagos, créditos, ajustes y total a pagar. Un total correcto puede esconder dos errores compensatorios. Verificar tanto las sumas por línea como el puente entre cargos corrientes y saldo final. Una factura multipropiedad se divide por cuenta con prorrateos documentados. Un escaneo ilegible pasa a revisión de campo individual conservando la imagen original. Un cambio de banco, remit-to o destinatario contra el maestro de proveedores bloquea el flujo externo y genera revisión independiente.

**Entradas del motor.** InvoiceRevision + contrato con vigencia + servicio contratado + snapshot para segmento y periodo + pruebas de hechos + política de redondeo. Salida por línea: billed_minor, expected_minor o null, delta_minor, currency, rule_id/version, base aplicada, pasos del cálculo, citas, estado de evidencia, prioridad y aprobación requerida. Si hay conflicto entre contrato y fuente pública, marcar regla en revisión y calcular únicamente las partidas independientes. Separar importe demostrado, hipótesis, oportunidad prospectiva y crédito recibido.

**Reglas Recology SF verificadas en el documento comercial de octubre de 2026.** [Hoja comercial](https://www.recology.com/wp-content/uploads/2026/09/SFO_BillBacker_COM_2026.10.pdf) · [Tarifas por clase de cliente](https://www.recology.com/recology-san-francisco/rates/)

| Regla | Cálculo y datos exigidos | Caso de prueba |
|---|---|---|
| Volumen semanal | Sumar nº de contenedores × capacidad en CY × retiros semanales por corriente y vigencia | Tres bins de 2 CY, tres veces por semana = 18 CY/semana |
| Diversion Discount | d=(reciclaje+compost)/total; descuento=clamp(d−0.25,0,0.75). Aplicar solo a porción volumétrica elegible. Verificar proveedor y elegibilidad por separación | 0%, 25%, 75% y 100% de desvío producen 0%, 0%, 50% y 75% de descuento. Volumen nulo abre revisión |
| Elevación | Para ubicación 4 pies o más arriba o abajo, prima 25% sobre base aplicable documentada | 3.99 pies, 4.00 y 4.01. El PDF primario incluye igualdad en 4 |
| Distancia | Para contenedor interior, 10% hasta 100 pies inclusive y 25% por encima de 100. Requerir atributo interior y medición | Exterior a 80 pies no activa automáticamente la regla. Interior a 100 y 100.01 cruzan de banda |
| Acceso | USD 18.64 por uso del mecanismo por bin/recolección; el fin de semana puede modificar el cargo | Registrar portón, bin, número de usos y fecha. Un portón común para siete bins exige corroborar el tratamiento acordado; la foto no liquida el crédito |
| Cartón excedente | USD 19.77 por 8 pies³ conforme al documento; distinguir material colocado fuera y volumen documentado | 8 pies³ sustentados = USD 19.77. Para fracciones exigir criterio de facturación antes de redondear |
| Contaminación | Evaluar por corriente y evidencia del cargo: reclasificación como basura o pérdida de descuento/recargo cuando corresponda | Una etiqueta visual no aplica por sí sola un recargo del 100%. Comprobar advertencia y base del cargo |
| Crédito y ajuste | Anclar el análisis a la notificación del cliente y a la fecha del servicio/partida; guardar envío y acuse | Factura con servicios de diferentes fechas genera elegibilidad por línea. Una simulación de fecha muestra qué importe queda en riesgo |
| Evergreen y escalador | Extraer renovación, aviso, unidad temporal, IPC de referencia, canal y fecha de recepción exigida | Contrato ficticio con aviso de 60 días. Probar año bisiesto, fin de mes, zona y recepción posterior al envío |

**Cálculo reproducible de la demo.** Escenario SoMa de 42 CY/semana: 18 basura, 12 reciclaje, 12 compost. Desvío volumétrico 24/42 = 57.142857%; descuento 32.142857%. Propuesta 10/14/14 = 38 CY/semana; desvío 28/38 = 73.684211%; descuento 48.684211%. Si se utiliza la base residencial proxy del estudio de USD 214.02 por CY-semana de servicio mensual, el componente variable ilustrativo es 214.02 × (42 − 24 + 0.25 × 42) = USD 6,099.57 frente a 214.02 × (38 − 28 + 0.25 × 38) = USD 4,173.39. Diferencia de ese componente = USD 1,926.18/mes. La hoja de Recology sitúa los USD 214.02 en edificios residenciales de seis o más unidades; una cuenta comercial real requiere su precio aplicable.

El Word informa USD 4,191.03/mes de cuatro errores y hasta USD 77,339/año combinando auditoría y redimensionamiento. Sólo presentar la cifra completa como resultado del motor cuando el fixture incluya los cuatro renglones, bases, orden de descuentos, evidencia y redondeos que la reproduzcan. Su anualización simple da USD 50,292.36; no constituye crédito ya cobrado ni posibilidad de reclamar doce meses retroactivos. No sumar dos escenarios que corrigen la misma línea. El capítulo económico del Word cita una referencia interna sin URL verificable para varios resultados.

**Fixture mínimo independiente implementable desde hoy.** Documento comercial sintético que declara explícitamente base volumétrica elegible de USD 1,000, desvío del 75% y servicio elegible. Facturado: USD 1,000 de volumen + USD 100 fijo − USD 400 de descuento = USD 700. Esperado: 1,000 + 100 − 500 = USD 600. Hallazgo: USD 100, identificado como descuento insuficiente. Al ingresar crédito parcial de USD 40, saldo por conciliar USD 60 y recuperación realizada USD 40. Un segundo PDF con otra tipografía y las mismas cifras debe producir exactamente la misma salida.

**Redimensionamiento.** Separar simulación prospectiva de auditoría histórica. Enumerar combinaciones permitidas de bins y frecuencias; descartar opciones que incumplan accesibilidad, espacio, frecuencia mínima, picos de generación o capacidad máxima con margen. Usar varias semanas y turnos para dimensionar; una foto de un bin medio vacío solo abre una hipótesis. Presentar costo esperado, sensibilidad a tarifas, porcentaje de días con riesgo de desborde y supuestos. Cambiar contrato o configuración exige decisión del cliente y fecha efectiva.

### Ingestión, precedencia y abstención

#### Crear y publicar la regla contractual

1. Mantener `POST /api/v1/uploads` para almacenar el PDF con `purpose=contract_pdf`. Cambiar la acción de la UI a «Revisar contrato». Una ruta dedicada crea una revisión `draft` vinculada a archivo, cuenta del transportista, sitio, organización, moneda y vigencia. El endpoint de auditoría de facturas acepta el propósito `invoice_pdf` y comprueba permisos del objeto, su cuenta y sitio.
2. Abrir un formulario donde el revisor registra página/fragmento citado, tipo de cargo, unidad, precio fijo o por unidad, base, intervalo de fechas y alcance. La extracción automática, cuando esté disponible, propone campos con cita. La aprobación humana publica la regla después de verificar compatibilidad de unidades y vigencia. Una revisión publicada permanece identificable aunque otra la sustituya.
3. Definir la precedencia por categoría. Acuerdo o tarifa aplicable según jerarquía explícita para la cuenta; conflicto de aplicabilidad pasa a revisión. La misma clasificación aplica a fechas, tipo de cliente, límites del servicio y recargos. Usar fecha civil del servicio y zona del sitio, incluyendo intervalo partido por cambio efectivo.
4. Al publicar, comprobar versiones esperadas, solapamientos y permisos dentro de una transacción. Guardar event_id, usuario, fecha, digest y decisión. El rol de campo no ve términos financieros. Una regla retirada no se usa en nuevos cálculos; su versión histórica se conserva para replay autorizado.

#### Separar campos y cálculo

| Registro | Entradas permitidas | Salida esperada |
|---|---|---|
| Observación de factura | Texto, OCR, cantidad y cargos declarados, líneas y coordenadas | `billed_minor`, fecha, categoría propuesta y citas de la factura |
| Fuente monetaria | Contrato aprobado o tarifa publicada aplicable, con versión y cita | Regla tipada, base, unidad, tasa y vigencia |
| Hecho de servicio | Calendario confirmado, comprobante, medida y evidencia del retiro cuando corresponda | Cantidad probada o estado pendiente; contexto de sitio/fecha/bin |
| Evaluación | Observación de factura + fuente monetaria + hechos requeridos | `expected_minor` calculado o null, `delta_minor` o null, estado, fórmula, insumos y origen |
| Disputa | Hallazgo elegible y vigente, pruebas, importe, destino y digest | Borrador revisable y autorización separada por versión |

Retirar el uso de `explicit_expected_minor` extraído del PDF como autoridad de importe. Preservar ese campo como texto declarado si sirve para la revisión. Reemplazar la rama `expectedMinor = billedMinor` por un cálculo específico desde una regla aprobada o un estado de revisión. La coincidencia exacta de importes requiere una fórmula ejecutada y fuentes. Tratar como pendiente una línea externa al alcance, una medición contradictoria, tasa sin unidad, cargo físico sin prueba y cualquier proxy residencial aplicado a una factura comercial real. Un driver ausente y un driver con valor cero tienen estados distintos.

Calcular con centavos enteros y tasas decimales exactas. Citar tipo de regla, versión, página, base, fecha, orden de operaciones y redondeo. Validar el puente entre cargos corrientes, saldo anterior, pagos, impuestos, descuentos, créditos y total. La presentación muestra tanto el total conciliado como el desglose de líneas pendientes. Varias líneas con diferencias opuestas permanecen visibles. La política de apertura de disputa solo incluye el importe reclamable confirmado y evita reusar un crédito conciliado.

#### Vencimientos, aprobaciones e histórico

1. Guardar fecha del servicio, fecha de recepción, fecha de notificación y acuse como campos distintos. Aplicar regla de ventana solo cuando el origen tarifario y el ancla se conocen. Mostrar resultados frontera para 30 días y alertas a menos de siete días conforme a la regla aprobada. Hacer determinista el calendario de renovaciones y su canal de notificación.
2. Sellar el paquete con digest de líneas, fuente, prueba, política de plazos, monto y receptor. Antes de despacho, releer revisión, permiso del aprobador y estado de la evidencia. Un cambio invalida aprobación y cancela/envía a revisión cualquier tarea pendiente. Si un efecto ya salió, preservar historial y abrir conciliación/corrección.
3. Diseñar migración compatible para casos históricos que carecen de origen suficiente. Agregar un estado de revalidación, listar candidatos afectados y crear nuevas revisiones con worker autorizado. Un paquete ya enviado permanece inmutable; el informe de auditoría señala su falta de respaldo. No modificar retroactivamente importes ni créditos asentados.
4. Aceptar comprobantes de crédito por cuenta, referencia, moneda, monto y asignación. Conservar sobrante sin inflar «recuperado» y proteger contra reintentos, concurrencia y reaplicación del mismo comprobante. Reproducir saldo parcial y completo al centavo.

**Aceptación financiera.** Casos con cargos correctos, sobrecobros y abstenciones generan distintas salidas. El caso dorado se demuestra con PDF normal y contrato separado, sin campos especiales con las respuestas. Una auditoría independiente reproduce cada renglón. Los casos históricos y la ruta de disputa pasan regresión.

### Aprobación, plazos y expediente

Máquina de estados de disputa: draft → needs_evidence o ready → approved → queued → sent → acknowledged → credited_partial / credited_full / denied / withdrawn. Una transición a delivery_unknown abre reconciliación. Si cambian monto, fuente, destinatario o evidencia, revocar aprobación anterior, recalcular digest y regresar a revisión. Un rechazo del transportista conserva el motivo y permite preparar una nueva versión. Un job nocturno reconcilia pendientes con respuesta y documento contable.

**Paquete de disputa.** Resumen de una página con cuenta y periodo, tabla billed/expected/delta por renglón, fórmula y cláusula, página original, referencia al evento físico, anexos autorizados, importe total, contacto y petición concreta. El borrador del modelo solo recibe hechos tipados y citas permitidas. Un validador comprueba que cada monto y cada identificador aparezca en la salida determinista. El supervisor revisa evidencia y lenguaje. El permiso de envío exige además destinatario autorizado, validez de aprobación y saldo disponible.

**Reloj.** La ventana descrita por Recology se refiere a ajustes y notificación. No programar simplemente “fecha de emisión + 30 días” para toda factura. Registrar fecha del cargo/servicio, envío, acuse y base de cómputo. Señalar líneas que entran en zona de riesgo en menos de siete días, aun si faltan pruebas. Priorizar por importe verificable, tiempo y factibilidad. Una notificación duplicada lleva al mismo caso mediante clave estable.

**Salida.** El PDF nuevo con cláusula separada pasa por la interfaz y conserva cifras, fuente, permisos y saldo tras recargar. Una línea sin fuente queda en revisión. Repetir un expediente antiguo si cambian reglas o migraciones.

## 6. Fase 2 · Cámara, voz y bitácora FieldScan

### Corrección de la pantalla móvil

1. Añadir `<video>` conectado al `MediaStream` existente en `CaptureSession`. Replicar el uso de `srcObject` y canvas de la vista de ingreso anterior. Tomar fotogramas acotados y pasarlos a `processCameraFrame` cuando la sesión está activa. Parar el muestreo y las pistas al cerrar, cambiar de cámara o desmontar la vista. Mantener la captura manual como recuperación.
2. Enlazar la propuesta al objeto de imagen, sesión y sitio. Peso y unidad se validan en la app. Confirmar un valor y su unidad antes de incorporarlos como hecho. Si la imagen está borrosa, la unidad falta o el modelo falla, mantener la propuesta pendiente y permitir otra captura.
3. Medir el recorrido con Safari en iPhone y HTTPS de confianza. Interrumpir la red después de guardar localmente; recargar, recuperar conexión y sincronizar. El mismo evento aparece una vez. Guardar SHA, dispositivo, versión, fixture y evidencias de recepción y reapertura.
4. Completar la voz dentro de la app como parte de la calificación local. Cablear un grabador al botón de la app, entregar los bytes y tipo a `stopAudioPtt` y procesar la transcripción mediante el adaptador correspondiente. Probar denegación de permiso, cancelación y falta de audio. Dejar intacta la capacidad de trabajar con cámara y texto solamente. [Captura compartida](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/packages/fieldscan-ui/src/CaptureSession.tsx#L317-L397) · [Controlador](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/packages/fieldscan-ui/src/sessionController.ts#L758-L903) · [Vista de ingreso](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/apps/web/src/views/IntakeUploadView.tsx)

### Sesión, objetos y recuperación

#### Recorrido móvil

1. **Seleccionar sitio y lote.** Abrir web HTTPS con sesión de usuario. Un código escaneado o un selector ofrece sitio, lote y bin. El servidor valida que esos identificadores existan en el alcance del usuario. Para un sitio sin QR usar selección e identificador visible. La sesión registra hora de dispositivo y hora de recepción por separado.
2. **Iniciar.** Pedir permiso de cámara al iniciar. Usar video local en primer plano, preferencia por cámara trasera y vista previa. Activar audio explícitamente mediante acción separada, mostrar indicador, pausa y parada. Probar iPadOS Safari, iPhone Safari y Android Chrome. En dispositivos incompatibles ofrecer foto manual, archivo o entrada de operador con procedencia. Para manos ocupadas, usar soporte y una sesión iniciada por el operario.
3. **Seleccionar evidencia.** Evaluar calidad y estabilidad de una muestra reducida de fotogramas en el dispositivo. Propuesta inicial de ensayo: 2–4 fotogramas por segundo para selección y requerir varias lecturas estables según tipo, calibradas con los fixtures. Mantener el original de alta calidad solo para los fotogramas relevantes. Evaluar nitidez, luz, reflejo, oclusión, estabilidad, presencia de unidad y encuadre. Guardar un fotograma anterior/posterior si ayudan al vínculo. Suprimir duplicados obvios por sesión sin descartar dos eventos legítimos con el mismo peso.
4. **Apoyar al operador en vivo.** Señal breve si el visor está borroso, la unidad queda fuera, falta una página, el QR pertenece a otro sitio o queda una observación sin confirmar. Usar audio de ayuda solo cuando se habilite. Interrumpir o cambiar de cámara invalida la comprobación de estabilidad anterior.
5. **Guardar por evidencia.** Captura de imagen y anotación como núcleo. Clips cortos opcionales alrededor del evento, y grabación de una sesión completa por fragmentos si el cliente lo pide y los dispositivos pasan la calificación. Guardar el desfase del evento desde el inicio y el offset dentro del clip para recuperar el fotograma. La expectativa de grabación es una sesión activa en primer plano. Bloqueo de pantalla, pérdida de permisos o cierre crean una interrupción visible; al volver se permite reanudar o finalizar lo que quedó.
6. **Cerrar y revisar.** Mostrar bitácora ordenada de retiro, observación, peso y documento. Cada propuesta enlaza su imagen, recorte o página. Confirmar los datos críticos, corregir y registrar razón, o cerrar con pendientes explícitos. Indicador de sincronización distingue guardado local, recibido por servidor y confirmado.

#### Identidad, cola y archivos

| Entidad propuesta | Campos que deben existir | Invariante |
|---|---|---|
| `field_capture_session` | id, org_id, site_id, operador, bin/lote opcionales, perfil, versión, estado, hora de inicio y fin | Sitio y propietario se fijan en servidor; los cambios generan evento |
| `capture_event` | id, sesión, secuencia, hora de dispositivo, hora de recepción, offset monotónico, origen, tipo y estado | Clave idempotente por org/sesión/evento. Secuencia permite detectar huecos, duplicados e interrupción |
| `capture_artifact` | stored_object_id, origen, hash, mime, tamaño, duración y referencia a derivado | Descarga autenticada y acceso heredado de sitio/organización |
| `field_observation` | campo, valor bruto, unidad, fuente exacta, versión, propuesta, confirmación o corrección | Un valor hablado o inferido permanece identificado como tal. Confirmar conserva valor anterior y autor |
| `evidence_link` existente | ids verificados de sesión/objeto/bin/retiro/boleta/factura, versión y motivo | Enlace privado dentro de la misma organización y alcance. El vínculo ambiguo se revisa |

Usar IndexedDB para una cola de blobs con límite de bytes y duración. Separar por sesión y usuario. Mantener chunks con número de secuencia, checksum y acuse. Reintento reutiliza la misma clave idempotente y valida consistencia del contenido. Reanudar al recuperar conectividad y al reabrir el navegador si la sesión sigue autorizada. Proteger cambio de usuario y logout para que otra cuenta no acceda a pendientes previos. Asegurar que una revocación produzca bloqueo visible y proceso de limpieza. Si el dispositivo alcanza la cuota, detener la captura con mensaje explícito o pasar a captura manual según espacio disponible.

La API reutiliza almacenamiento privado y exactitud de hash de VeriWaste. Los objetos siguen estados staging, disponible, confirmado o eliminado. Validar formato real, tamaño y duración antes de usar el archivo. Conservar originales, almacenar visualizaciones derivadas separadamente y comprobar integridad al exportar. Prohibir acceso anónimo a horas, fotos, PDFs, audio y metadatos del sitio. La retención de voz/clip es configurable por perfil. Enviar material al proveedor solo cuando está habilitado y restringido para ese propósito.

#### API orientativa y compatibilidad

| Operación propuesta | Resultado y validación |
|---|---|
| `POST /api/v1/field-sessions` | Crea o devuelve la sesión por clave. Usuario, site_id y autorización se verifican desde servidor |
| `POST /api/v1/field-sessions/{id}/events` | Ingresa propuesta o evento de dispositivo, devuelve acuse y versionado; referencia a `object_id` existente o subida controlada |
| `GET /api/v1/field-sessions/{id}` | Devuelve bitácora y permisos efectivos. El rol de campo ve la evidencia necesaria |
| `POST /api/v1/field-sessions/{id}/finalize` | Transición idempotente, mantiene temporales y faltantes pendientes. Cerrar y publicar hechos son transiciones distinguibles |
| `POST /api/v1/field-observations/{id}/confirm` | Confirma o corrige por expected_version; publica mediante ruta de dominio o produce tarea de revisión |

Mantener `POST /evidence`, confirmación y resolución existentes para el dominio de fotos, según contratos API publicados. Los nuevos endpoints son propuestas de este plan. Hacer pruebas de compatibilidad antes de sustituir cualquier contrato actual. Si un cliente antiguo envía solamente una foto o una boleta, conservar su recorrido válido con estado de fuente y sin sesión obligatoria.

**Aceptación de captura.** Operar cámara en dos dispositivos móviles, completar una sesión con red estable y recuperar otra después de cortar conexión. Un foto-evento duplicado termina en un único registro. El revisor puede abrir el original correspondiente a cada campo confirmado.

### OCR, visión y propuesta con fuente

1. **Identificación del tipo.** Clasificación preliminar entre `scale_display`, `weight_ticket`, `invoice`, `container`, `other`. Mostrar lo detectado y aceptar corrección rápida. Una foto legible puede procesarse aunque el modo actual del operario no coincida con el tipo. Acotar trabajo por sesión con lease y presupuesto.
2. **OCR apropiado.** Priorizar PDF original para factura. Extraer texto nativo, luego OCR página por página cuando el extractor lo requiera. Conectar un hook real al worker y comprobar formato escaneado con fixture. Para visores, preferir recorte y lector de números/unidades y usar multimodal para interpretación/derivación de contexto. Para boletas o facturas complejas evaluar Textract u OCR local contra un oracle de campos; el modelo devuelve datos brutos, página/ROI y razón de abstención. Probar separadores decimales, `lb`, `kg`, `short_ton` y `metric_ton`.
3. **Bedrock desde backend.** Usar el adaptador de FieldScan como referencia y elegir un modelo compatible con imágenes y salida estructurada en región de prueba. Aceptar JSON validado por esquema más verificaciones semánticas. Registrar modelo, latencia, tokens, campos rechazados y costo observado. Limitar intentos y escalamiento. Probar conexión real con fotos sintéticas y replay desde respuesta congelada. Si el modelo que analiza video no admite audio, procesar la narración por una ruta de transcripción independiente.
4. **Peso.** Conservar valor y unidad vistos, decimal bruto, tipo `gross`, `tare` o `net`, fuente y confirmador. Un valor `260` sin unidad queda pendiente. Dos lecturas estables de distintos tiempos no equivalen al mismo lote. Si la boleta muestra bruto/tara/neto, ejecutar comprobación de balance usando tolerancia basada en resolución declarada del visor y política sintética. Si voz y documento discrepan, abrir discrepancia mostrando ambas fuentes. El destino que alguien pronuncia queda como indicado hasta recibir prueba.
5. **Audio.** Guardar un fragmento voluntario cuando el operador lo inicia y reutilizar push-to-talk, si corresponde. Asociar marca temporal de transcripción a la sesión y distinguir texto leído de instrucción al sistema. La narración ayuda a etiquetar retiro y contexto. Cantidades y acciones críticas pasan la misma verificación de documento/autoridad. En la demostración usar audio guionado y participantes que hayan aceptado grabarlo.
6. **Corrección y publicación.** Presentar candidatos con recorte y estado `proposed`, `confirmed`, `needs_review` o `contradictory`. El formulario pide solo los campos faltantes. El revisor puede no determinar un valor. Un resultado aceptado publica evento de dominio y actualiza el ledger idempotentemente. Una corrección genera nueva revisión y vuelve a evaluar enlaces y expedientes afectados.
7. **Asociación.** Vincular por organización, sitio, ID de bin/lote, cuenta del transportista, número de boleta o retiro y ventana temporal con política explícita. Inicio/fin de turno fuera de línea y deriva de reloj se evalúan con marcas separadas. Cuando hay dos candidatos plausibles, ofrecer decisión de operador y conservar por qué. Una foto previa al retiro registra estado previo. La confirmación de retiro requiere ticket, evento o evidencia correlacionada conforme al tipo de cargo.
8. **Duplicados.** Diferenciar hash de bytes idéntico, copia transcodificada y misma boleta con otra foto. Usar la identidad de comprobante dentro de cuenta, instalación y fecha, con historial de correcciones. Un número reutilizado legítimamente por otra cuenta no se deduplica globalmente. Los pesos repetidos de lotes distintos se cuentan por separado.
9. **Destino.** Separar `declared_destination` de `verified_destination`, y registrar instalación, fecha, referencia y evidencia emitida por el receptor/pesaje según el fixture. Los datos pendientes figuran en registros de campo y en cobertura. Revisar el contrato existente de `POST /weight-tickets`, que hoy pide `destination_facility` no vacío y booleano; adoptar un borrador o DTO versionado compatible. Evitar forzar un valor de relleno para publicar.
10. **Calidad del flujo.** Añadir feedback en línea con p50/p95 de reconocimiento observado, vueltas de recaptura, tiempos pendientes y consumos. Un job lento no bloquea finalizar la sesión. Cola, aprobación y alertas toleran reinicio del worker, errores del proveedor y recuperación de conectividad.

**Aceptación de percepción.** El expediente recorre sesión → peso/boleta → lote → destino confirmado o pendiente. Cada dato crítico se reproduce desde su fuente. Contrastar el flujo automático asistido con foto/carga manual, incluyendo casos de iluminación adversa, ruido y desconexión.

**Salida.** En Safari del iPhone 13 Pro Max y iPad Air M4, mostrar cámara, obtener un fotograma legible de `260 lb`, confirmar peso/unidad y reabrir el caso con su imagen. La unidad ilegible, la denegación de permiso y un corte de red conducen a revisión o recuperación explícita, sin doble evento. Probar micrófono y transcripción de un fragmento breve. Repetir en Chrome del Samsung Galaxy A15 si se declara cobertura Android. Para clips audiovisuales en primer plano, grabar un clip sintético corto, verificar sincronía y recuperación, y registrar compatibilidad y límites del equipo.

## 7. Fase 3 · Separación, Zero Waste, destino y fianzas

### Correcciones de evidencia y pagos

1. `rsco.ts`. Mantener separado el destino declarado. Para verificar la recepción, exigir un objeto del expediente con vínculo comprobable al mismo lote/ticket y ámbito autorizado. Aplicar la regla tanto en el alta como al cambiar estado. Preservar el historial y dejar registros antiguos sin sustento pendientes de revisión mediante la migración que se defina.
2. `deposits.ts`. Conservar estados separados para potencial, listo para presentar y recibido. Calcular readiness desde evidencia elegible vinculada y las reglas del expediente. Un valor positivo informado en el cliente solo puede aportar una propuesta.
3. Registrar cada pago con una referencia estable del comprobante y una garantía de unicidad en base de datos, dentro de la misma transacción que aplica el pago. Un retry idéntico devuelve el resultado anterior. Un retry con la misma identidad y monto distinto se rechaza y queda trazable. Mantener pagos parciales distintos y verificar que el saldo conserve el total.
4. Verificar que la masa pendiente y las partidas sin comprobante sean visibles en pantalla y exportación. Probar recepción de otro lote, otro sitio y otra organización, documento faltante, duplicado y reintento concurrente. [Registro Zero Waste](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/apps/api/src/routes/rsco.ts#L459-L554) · [Fianzas](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/apps/api/src/routes/deposits.ts)

### Observación, verificación a tres bandas y acción

**Flujo móvil de dos pasos.** Un QR identifica sitio y bin; el servidor verifica la asignación del usuario. Paso 1: encuadrar abertura y contenido, seleccionar corriente y pre/post retiro. Paso 2: confirmar etiquetas resaltadas o corregir con un toque. Contemplar foto borrosa, bin equivocado, oscuridad, obstrucción, contenedor vacío y falta de señal. Persistir pendiente local con UUID temporal y expiración declarada, sincronizar con idempotencia, borrar copia local después del acuse. Medir por separado tiempo de captura y tiempo de inferencia. Objetivo inicial de experiencia: mediana de captura inferior a 10 s en un bin ya identificado.

**Salida de visión.** Corriente declarada, banda de llenado (0–25, 25–50, 50–75, 75–100%, desborde), materiales visibles, indicios de impropios, oclusión, calidad y motivo de abstención. No equiparar porcentaje de píxeles con contaminación volumétrica ni inferir peso de una fotografía. El operario puede marcar “no se distingue”, cambiar material o adjuntar observación adicional. La confirmación del material visible no confirma automáticamente que se retiró el bin.

| Señal | Regla de enlace | Decisión resultante |
|---|---|---|
| Contrato + factura | Misma org, sitio, cuenta, corriente y vigencia | Concordancia documental, pendiente evidencia física si la partida depende del servicio |
| Slot de servicio + foto previa | Mismo bin y ventana temporal definida para el sitio | Evidencia de presentación/condición; retirada aún sin comprobar |
| Ticket del transportista o pre/post coherente con registro de turno | Emparejar identificadores, revisar fechas y posibles retiros intermedios | Recogida corroborada con fuente y nivel de confianza; excepción si hay contradicción |
| Dos candidatos posibles | Sin desempate verificable por ID o revisión humana | Estado AMBIGUOUS; elegir manualmente y registrar motivo |
| Misma foto reutilizada | Hash exacto; similitud visual como señal secundaria | Excluir duplicado del conteo; un revisor determina si puede apoyar otra afirmación |
| Foto ajena a la fecha o sitio | Filtrar antes de calcular coincidencias | Bloqueo del enlace, conservar motivo y permitir corrección autorizada |

**RSCO.** Clasificar elegibilidad por cuenta: compactador roll-off o al menos 40 CY/semana de servicio sin compactar; considerar todas las corrientes. Con 38 CY, compactador desconocido o servicio incompleto, mostrar “elegibilidad pendiente”. Requerir configuración de servicio formalmente cambiada antes de actualizar clasificación real. Para autoevaluación, las referencias municipales indican límites por volumen de 5% compost, 10% reciclaje y 25% basura; el FAQ citado también señala vidrio en compost y e-waste/residuos peligrosos. Versionar reglas por tipo de cuenta, contrastar el protocolo vigente y enviar igualdades ambiguas o datos insuficientes al ZWF. Distinguir observación, autoevaluación profesional y auditoría oficial. [SF Environment](https://www.sfenvironment.org/es/node/3775)

**Acción correctiva.** Registrar lugar, turno, corriente, incidencia, material, responsable, instrucción, plazo y evidencia de seguimiento. El plan RSCOP es un borrador revisable con hallazgos, formación impartida, medidas, fechas y firma del responsable. Permitir inglés, español y posteriormente chino para captura y avisos, preservando códigos de material independientes del idioma. El estudio menciona ocho bolsas al día durante una semana como referencia de muestreo: parametrizar por sitio y documentar representatividad; no generalizarlo como mínimo legal.

### Medición y reportes

#### Observación y medición

- Retirar de la ruta `GET /api/v1/rsco/:siteId` la asignación del porcentaje 15%/0% basada en rótulos. Separar material visible, etiqueta propuesta, confirmación, peso o volumen medido, y evaluación normativa. Una observación puede ser útil aunque `observed_contamination_pct` sea null.
- Guardar período de observación, corriente, muestra y método. Un porcentaje se calcula con numerador y denominador de la misma unidad y scope. Prohibir convertir el área de píxeles de una imagen en porcentaje de volumen del contenedor. Una foto de material claramente impropio puede abrir una tarea con la evidencia correspondiente.
- Versionar elegibilidad y reglas de cada jurisdicción. Para el fixture SF usar el ancla de volumen de servicio de 40 CY/semana o compactador roll-off según el supuesto del paquete. Un dato de configuración desconocido produce revisión cuando determina el resultado. Evaluar igualdad en los límites, distinguir observación/autoevaluación y nunca presentar el resultado sintético como auditoría municipal. Los criterios reales se publican solo tras validar el texto primario y la categoría aplicable del sitio.
- Verificar fecha de evaluación y vigencia de la configuración, contenedores, frecuencia, fase anterior/posterior y calidad. Aplicar corrección con razón y control de versión. Si se detecta un hallazgo en un turno, guardarlo para análisis histórico. El resumen del estado actual usa el período seleccionado y revela cobertura incompleta.
- Asociar cada acción correctiva con evidencia original, responsable, fecha objetivo, nueva observación y estado. Un borrador RSCOP enlaza hechos revisados y referencias al plan. La confirmación humana del material visible no certifica cantidad global ni prueba retiro.

#### Trazabilidad y reportes

1. Establecer masa observada, documentada, válida, duplicada, estimada y con destino acreditado. Definir qué poblaciones aparecen en cada numerador y denominador. Excluir duplicados de totales y mostrar la discrepancia cuando hay dos valores no resueltos del mismo lote.
2. Mantener en el ledger los lotes sin destino. Publicar métricas de cobertura con la masa pendiente visible. Expresar explícitamente «desvío de la masa con destino acreditado» cuando sea un cálculo parcial. Si el reporte exige todas las transferencias o una duración determinada, dejar el valor completo pendiente hasta alcanzar la evidencia.
3. Para SB 253 categoría 5 retirar el mapeo automático corriente → tratamiento. Seleccionar tratamiento y factor por evidencia, método aceptado, alcance, fecha, unidades y versión del factor. Un cálculo parcial muestra cobertura y sus tratamientos confirmados. Los valores sintéticos permanecen bloqueados para exportación oficial; las salidas de calificación se identifican como ensayos. Integrar un test de cambio de factor a mitad de período con regla de selección explícita.
4. Para SB 1383 organizar material, servicio y evidencia por tipo de cuenta en plantilla de ensayo. Para TRUE, distinguir lectura de tickets, período reportado, cobertura, método y destino. El escenario de once meses o un mes sin registros se presenta como incompleto. Mantener SB 54 como referencia versionada de seguimiento, con muestras sintéticas y sin inferir obligaciones de participantes reales. El megaplán base conserva detalles de cada marco.
5. Exportar ZIP con resumen, CSV/JSON de hechos, unidades, procedencias, faltantes, método, factores y hash de objetos autorizados. El manifiesto permite reproducir importes y masa. Generar nueva revisión cuando cambia una observación confirmada; preservar el ZIP original. Probar filtros por sitio/período/permisos y abrir cada enlace desde dos roles.
6. Registrar fianza o saldo potencial como referencia de un expediente, como parte del cierre de trazabilidad. Definir estado de cobertura para preparar el trámite. La confirmación de un pago requiere un comprobante distinto y conciliación. Conservar por separado masa acreditada, elegibilidad de entrega documental y dinero efectivamente recibido.

### Registro Zero Waste y exportaciones

| Proyección | Entradas | Salida y tratamiento de faltantes |
|---|---|---|
| SB 1383 | Orgánicos, servicio contratado, recogidas, educación, inspecciones; si corresponde, recuperación de alimentos y receptor | Índice por sitio y periodo. Aplicabilidad según tipo de generador y jurisdicción; mostrar obligaciones sin evidencia |
| SF RSCO / RSCOP | Grandes generadores, autoevaluaciones, notificaciones oficiales, acciones y ZWF | Serie de observaciones separada del expediente oficial. Adjuntar orden o auditoría municipal cuando exista |
| SB 253 / GHG categoría 5 | Masa por material, destino/tratamiento de terceros, año y factor con unidad y fuente | kgCO₂e = Σ(masa normalizada × factor compatible). Marcar método, incertidumbre y cobertura. Identificar si se reporta como proveedor o entidad obligada |
| TRUE v2 | Alcance de instalaciones, registros de doce meses, masa por corriente, destino y exclusiones según versión | Indicador ponderado por masa, referencia a tickets y metodología, faltantes y pasos pendientes de revisión. Los CY contratados no sustentan solos certificación |
| SB 54 y ampliaciones | Metadatos de envase/productor y fuentes normativas si el cliente los requiere | Vigilancia normativa versionada. Activar cálculos solo tras definir sujeto, unidades y obligación aplicable |

Ejemplo sintético de verificación ambiental: 600 kg reciclados, 300 kg compostados y 100 kg dispuestos, todos con destino acreditado en el mismo perímetro. Desvío por masa = 900/1,000 = 90%. Un segundo sitio sin tickets muestra cobertura incompleta y sin porcentaje certificado. Para un tratamiento con 2 t y factor ficticio de prueba 30 kgCO₂e/t, resultado esperado 60 kgCO₂e. Marcar el factor como sintético; impedir exportarlo como factor oficial. Evitar doble conteo si manifiesto, factura y ticket describen el mismo traslado.

**Formato.** ZIP por periodo con resumen legible, CSV de hechos y unidades, JSON de manifiesto, digests, reglas, metodología, cobertura y anexos permitidos. Enviar el mínimo de información necesario al destinatario. Congelar versión del reporte para reproducirlo; una corrección posterior genera revisión y un diff de totales. Incluir fecha, revisor y confirmación de destinatario antes de cualquier presentación externa. [GHG Protocol, categoría 5](https://ghgprotocol.org/sites/default/files/2022-12/Ch5_GHGP_Tech.pdf) · [CARB, SB 253](https://ww2.arb.ca.gov/2023-senate-bill-253-wiener-scott-climate-corporate-data-accountability-act-chaptered) · [TRUE, guía de datos](https://true.gbci.org/sites/default/files/resources/TRUE-Diversion-Data-Technical-Guidance_1.pdf)

**Salida.** El destino permanece pendiente hasta vincular evidencia del mismo lote y aprobarla con un rol autorizado. Una foto sustenta observaciones. Una muestra medida sustenta un porcentaje. La elegibilidad se obtiene de tickets relacionados y dos intentos concurrentes con el mismo pago contabilizan uno. Un pago parcial distinto se admite. La rectificación crea una nueva exportación y conserva la original.

## 8. Fase 4 · Integraciones, agentes, fábrica y operación

### Conectores y perfiles

| Flujo | Implementación pendiente | Verificación |
|---|---|---|
| OCR de escaneo | Validar el OCR de §6 con el extractor real y con cola/manual review. Limitar PDF y páginas por tarea | PDF escaneado, multipágina e ilegible. El revisor ve qué página falló y puede completar |
| Bedrock | Verificar el adaptador real en la ruta normal del worker. Auditar los puntos que aceptan `liveModelRunner` y enlazar el caso de visión de campo | Una sesión con Bedrock sobre insumos sintéticos y otra sin red con replay. El backend nunca envía archivos si política o presupuesto lo bloquean |
| Apify y tarifas | Verificar `mcpRunner` en la ruta API y el cron. Seleccionar fuente registrada y herramientas acotadas. Persistir original fechado, hash, versión del extractor, diff, candidato y aprobación separados | Publicado intacto ante caída; rollbacks de candidato; dos snapshots válidos con vigencia distinta. Caso conectado con fuente pública autorizada o actor de ensayo sobre página sintética |
| Tareas programadas | Planificador por zona del sitio para riesgo de vencimiento, renovación y conciliación. Controlar registro por fecha y catch-up. Calcular prioridad por importe documentado, fecha y evidencia faltante | Alerta aparece una vez, se actualiza al corregir evidencia y respeta cambio de hora |
| Expediente de disputa | Abrir borrador con líneas, soporte, acuse esperado y canal. Plantilla bilingüe según necesidad. Guardián comprueba que los datos publicados existan y que todos los insumos del digest sigan vigentes | Correo a receptor sintético, exportación manual, estado pendiente, enviado y conciliado diferenciados |
| Comunicaciones de ensayo | Buzón local y avisos dentro de la app. La voz del operador se califica en §6 | Un expediente aprobado llega al receptor sintético y se registra su acuse |
| Entrega incierta | Idempotencia cuando el proveedor ofrece clave y referencia; conciliación por acuse antes de reintento | Timeout antes y después de aceptar entrega, reinicio y acuse tardío sin duplicación |
| Fábrica y supervisión | Actualizar manifiesto de herramientas por agente, límites por sesión/sitio, trazas y plantillas. El guardián produce decisión y motivos, el código hace cumplir política | Auditoría reconstruye cómo se decidió cada resultado. Promoción/rollback de plantilla con regresión sobre versión congelada |

**Inteligencia de fuentes.** Apify recibe solo fuentes públicas aprobadas con límites de tiempo/gasto/resultados. Usar fuente sintética controlada para forzar texto alterado, encabezado válido y contenido vacío. Si se contrasta con un tarifario público, distinguir la lectura real de la fuente de los datos operativos sintéticos. Una consulta en vivo puede proponer una nueva tarifa. La revisión y su fecha efectiva autorizan uso en una cuenta. Si sincronización falla y existe snapshot vigente, continuar señalando antigüedad. Si falta vigencia aplicable, el caso queda pendiente.

**Diseño del worker.** Limitar concurrencia inicial para el Mac mini, procesar lotes acotados y separar tareas lentas de la API. Persistir progreso antes de llamadas externas. Usar claves estables, leases renovables y fencing antes de persistir resultado. Establecer timeout, número máximo de reintentos, presupuesto y un motivo humano para cancelar o repetir. En salida externa, diferenciar fallo conocido (puede reintentarse según política) y efecto incierto (conciliar primero).

**Aceptación de integraciones.** Los reportes y finanzas reflejan únicamente hechos o supuestos identificados. Correo y alertas terminan en un receptor de prueba con huella verificable. Los conectores tienen replay completo y, cuando se dispone de credenciales, prueba conectada documentada. Diferenciar dinero detectado, elegible, reclamado, abonado y ahorro futuro modelado.

### Fuentes, vigencias y degradación

Mantener un registro administrado de fuentes para Recology SF, SF Environment, CalRecycle y, si un contrato lo requiere, índices de combustible/diésel de DOE. Cada fuente especifica jurisdicción, tipo de servicio, frecuencia, parser, URL autorizada, última revisión y responsable. Apify recupera datos públicos. Contratos y facturas privadas entran por carga, reenvío de correo autorizado o API oficial.

1. El scheduler crea un job por fuente y periodo. Consultar herramientas disponibles del servidor MCP, fijar las necesarias para lectura, actor/versión y esquema; el Word propone rag-web-browser y web-fetch. Verificar disponibilidad real y limitar resultados, páginas, tiempo y gasto por ejecución.

2. Capturar documento original, URL final, fecha, cabeceras relevantes y SHA-256. Restringir redirecciones y tamaño. Si MCP cae, cargar copia verificada con fecha visible o importar manualmente; jamás atribuir “en vivo” al replay.

3. Parsear a reglas candidatas. Comparar cantidades, unidades, elegibilidad, fechas y cambios de texto contra el último aprobado. Una página sin cambios actualiza fecha de consulta sin crear otra tarifa.

4. Probar el candidato con el conjunto de casos del municipio. Un revisor independiente publica o rechaza el paquete. Un cambio retroactivo lista las auditorías potencialmente afectadas; cada recálculo produce nueva versión y notifica discrepancias.

5. El cron corre en el worker local. En una futura escala de más de 50 franquicias, usar schedules de plataforma y webhooks autenticados; almacenar external_run_id, deduplicar callbacks y revalidar ACL. El transporte MCP por sí solo no programa tareas. [Apify MCP](https://docs.apify.com/mcp)

### Supervisión, plantillas y trazas

La fábrica construye y mejora el software. Los agentes operativos procesan expedientes de clientes. Separar credenciales, memoria, herramientas y despliegues de ambos grupos. La fábrica trabaja sobre el repositorio y datos sintéticos. Un agente operativo no puede modificar código, reglas publicadas, contratos, políticas de autorización o su propio presupuesto. Esta separación permite incorporar el patrón de las tres transcripciones sin convertir cada factura en una conversación entre modelos.

| Rol operativo | Entrada → salida | Herramientas y autoridad |
|---|---|---|
| Coordinador | Job tipado → etapas y estados persistidos | Máquina de estados; decide rutas con reglas, tiempo y presupuesto |
| Extractor | PDF/OCR → campos y citas | Lee el documento asignado, devuelve JSON validado. Sin envío ni cálculo financiero |
| Analista visual | Copia de foto → bandas, etiquetas y abstención | Acceso a la foto asignada y taxonomía del sitio |
| Agente de fuentes | Fuente pública registrada → candidato con diff | MCP limitado a fuentes permitidas y máximo de resultados; publicación humana |
| Redactor | Hallazgo validado → borrador y citas | Solo campos autorizados y plantillas. No añade tarifas, compromisos o destinatarios |
| Guardián | Expediente, permisos, resultados fijos → PASS/BLOCK/REVIEW y razones | Verificador determinista obligatorio más revisión semántica independiente si aporta valor. Un PASS semántico no anula un bloqueo de política |
| Despachador | Aprobación vigente → intento, referencia y estado | Único componente con credencial de canal. Revalida actor, paquete, destinatario y cuota |

**Router.** Priorizar parser convencional, modelo compacto o humano según legibilidad y finalidad. Escalar al modelo más capaz solo para anomalía justificada, con tope de tokens y coste. El Word propone familias Haiku/Sonnet para extracción y redacción y Terra para visión. Guardar nombres como perfiles configurables; al instalar, calificar el modelo realmente disponible en el Mac o API, versión, licencia, ventana, calidad y precio observado. En replay sustituir inferencia probabilística por la respuesta canónica archivada, conservando metadatos que identifiquen replay. Nunca comparar resultados de replay con latencias de producción.

**Protocolo de la fábrica.** El coordinador abre una tarea con problema, contexto mínimo, archivos permitidos, criterio de aceptación y casos de prueba. El responsable financiero, de campo o de integraciones trabaja en rama/worktree aislado. Un verificador separado ejecuta los oráculos congelados y adjunta resultados, cambios de costo y regresiones. El mantenedor de plantillas recibe únicamente mejoras generalizables, crea una versión candidata y prueba la migración de una instancia antigua. Promoción humana a staging, canario y reversión hacia la versión anterior. Mantener un changelog de qué clientes/municipios usan cada plantilla.

**Configuración por fábrica.** Especificar owner, propósito, triggers, esquemas de entradas y salidas, referencias permitidas, tool_allowlist, permisos, estado durable, presupuesto por tarea/día, deadline, max_steps, política de parada y responsable humano. Ejemplo financiero: una extracción inicial y una reparación de JSON; luego revisión si sigue inválido. Una disputa bloqueada no se reabre por insistencia del modelo. Los cron propuestos son sincronización diaria, revisión de vencimientos por la mañana y conciliación por la noche, siempre con timezone del sitio, llave de deduplicación por fecha y recuperación de ejecuciones perdidas.

**Agents Watching Agents.** Cada operación emite trace_id/span_id/parent_id, tipo de agente, versión de prompt/modelo, tokens normales/caché, duración, metadatos de herramienta, coste conocido o estimado, política y motivo. Guardar en el Mac y exponer consola con filtros por org, sitio, run y estado. Registrar también decisiones de código y abstenciones; mostrar por qué un auditor puede reproducir una línea incluso cuando el proveedor del modelo está caído.

**Waste Economics Arena.** El equipo BLUE propone parsers, prompts o reglas. RED prepara variaciones sintéticas de formato, errores de unidad, cláusulas contradictorias, evidencia insuficiente, créditos ya aplicados y tentativas de instrucción incrustadas en documentos. El oráculo financiero es código/tabla independiente y el visual es revisión experta. Separar desarrollo, validación y holdout por proveedor, sitio y periodo; variantes de un mismo PDF permanecen juntas. Optimización mensual estilo GEPA después de disponer de etiquetas suficientes. Evaluar precisión, costo, cobertura, tiempo humano y bloqueos indebidos. Una subida de dólares “detectados” jamás basta para publicar una versión.

### Validar el ciclo de desarrollo

Usar un fallo real reproducido con datos de prueba. Congelar oráculo, aislar el cambio en una rama o checkout, ejecutar una evaluación independiente y preparar el PR para revisión humana. Guardar el resultado y probar reversión de plantilla. Registrar el ciclo que efectivamente se observó, vinculando el caso con el defecto y el commit.

### Pantallas y flujos de interacción

| Vista | Primera acción | Información y finalización |
|---|---|---|
| Intake & Upload, sustituto local del formulario Wix | Elegir sitio o escanear QR; cargar PDF, contrato o foto | Previsualizar, confirmar corriente/periodo, ver estado y corregir campos. Duplicado remite al caso anterior |
| Audit & 30-Day Recovery Cockpit | Abrir la partida con mayor valor en riesgo de vencer | Columnas cobrado, esperado, diferencia, evidencia y fecha base. Seleccionar hallazgos, inspeccionar originales y aprobar versión concreta |
| RSCO & Zero Waste Ledger | Elegir periodo, sitio y corriente | Diferenciar servicio contratado, registros de campo, peso y destinos. Abrir alertas, asignar acción, exportar cobertura y faltantes |
| Agents Watching Agents | Abrir el trace_id de la auditoría | Ver etapas, reglas/modelos, costo y decisión del Guardián; filtrar por demora, bloqueo o revisión y ejecutar replay autorizado |

Estados visuales obligatorios: vacío inicial con acción pertinente, carga parcial, pendiente de red, extraído, en revisión, vencimiento incierto, bloqueado por evidencia, canal simulado, enviado y crédito conciliado. Moneda y unidad siempre visibles. En el cockpit usar colores acompañados de texto; las etiquetas financieras principales son “posible”, “validado”, “reclamado” y “abonado”. Los valores de una cuenta demo llevan etiqueta persistente de escenario sintético.

### Backup, restore e incidencias

**Versionado y despliegue.** Etiquetar commit, esquema, reglas, modelos, precios, prompts y versión de plantilla. CI o runner local ejecuta lint/tipos, unitarios, integraciones con Postgres real, pruebas UI de escritorio/móvil, suite dorada y políticas de acceso. Probar migraciones desde una copia anterior con facturas abiertas. Usar expandir → poblar → verificar → retirar. Conservar compatibilidad durante la ventana de reversión. Cambiar modelo, prompt o tarifa es un release con comparación de casos, no una edición silenciosa.

**Respaldo.** Meta inicial de piloto para negociar: RPO 24 h, RTO 4 h. Copia cifrada diaria de Postgres y objetos, manifiesto de digests, referencia a claves recuperables y copia en medio distinto autorizado. Tomar snapshot coherente fijando watermark o consistencia del conjunto; conservar objetos anteriores mientras el backup está activo. Restaurar cada semana en otra base, con dispatch apagado, comprobar hashes, políticas RLS, totales, reportes y replay. Una copia en el mismo SSD no cubre la pérdida del Mac.

| Alarma | Actuación | Criterio de recuperación |
|---|---|---|
| Cola estancada o presión de memoria | Pausar inferencia, revisar leases, bajar concurrencia, terminar manualmente un expediente | Job progresa; no hay doble factura o envío |
| Apify cambia de esquema o falla | Conservar snapshot aprobado, marcar antigüedad, revisar diff y parser | Fuente y hash nuevos, suite por municipio aprobada |
| Modelo devuelve JSON incoherente | Registrar causa, una reparación acotada y cola humana | Revisor valida datos y se reproducen montos |
| Error de aislamiento | Suspender acceso o conector afectado, conservar auditoría, revocar sesiones, identificar alcance | E10 completo y revisión de objetos/exportaciones |
| Envío incierto | Congelar reintento, consultar proveedor o buzón, enlazar referencia | Un único historial por intento y estado explicado |
| Disco casi lleno o apagón | Rechazar cargas nuevas de forma explícita, preservar base, recuperar jobs incompletos al reiniciar | Integridad de hashes, presupuesto de espacio y smoke verde |
| Regla publicada errónea | Desactivar versión, localizar todos los run_id afectados, recalcular y cancelar borradores obsoletos | Diff por expediente y notificación al revisor si ya hubo envío |

**Salida.** Hay trazas, permisos y rollback verificables. Un PDF escaneado pasa por OCR; una foto sintética va del dispositivo al worker por la ruta elegida. Probar replay desconectado y cada integración que se declare en vivo con su perfil de ensayo. Un ping solo acredita disponibilidad.

## 9. Fase 5 · Dataset, oráculos, métricas y matriz

Generar fixtures versionados de forma reproducible. En su manifiesto guardar identificador, semilla, versión del generador, fecha de reloj, hash, licencia de cada recurso, origen sintético y variante esperada. El valor esperado debe existir en un oráculo aparte del archivo de entrada. Un PDF de factura representa lo normal que vería el auditor. Evitar incluir la respuesta en metadata, nombre, campo oculto o instrucción al OCR. El oráculo debe ser verificable por fórmula de referencia, cálculo manual documentado o revisión de etiqueta experta. Separar fixtures de desarrollo, regresión y evaluación ciega. Mantener variantes del mismo original en el mismo grupo.

### Dataset mínimo de calificación

| Grupo | Cantidad propuesta | Cobertura |
|---|---:|---|
| Organizaciones | 2 | Organización Azul y Verde, 2 sitios en Azul y 1 en Verde, roles separados y grants revocables |
| Tarifas y contratos | 8 | Dos vigencias, conflictos, corte en período, fijo, variable, descuento, cargo físico y contrato sin compatibilidad |
| Facturas PDF | 20 | 5 limpias, 9 con diferencias, 6 con incertidumbre o fallos, 3 formatos, digital, fotos y escaneado |
| Media de visor | 40 fotogramas y 8 clips | Legible, animación de peso, truncado, unidad ambigua, cambio de kg/lb, reflejo, rotación, poca luz y baja conectividad |
| Boletas y recepción | 12 | Bruto/tara/neto, duplicadas con variación visual, choques de número legítimos, destinos documentados y pendientes |
| Contenedores | 24 imágenes y 4 secuencias | Antes/después, material visible, falso candidato, oclusión y no concluyente |
| Audio | 12 fragmentos generados o guionados | Dos idiomas si se ofrece bilingüe, ruido, comienzos/fin, contradicción peso/voz y falta de pista |
| Sesiones completas | 10 | Variantes de las tres necesidades en escenarios multicuentas, al menos dos fallos por dispositivo y una duplicación concurrente |
| Holdout | Al menos 20% por familia cuando sea viable | Datos independientes, diseños de documento y eventos diferentes. Abrirlo solo tras congelar versión candidata |

Estas cantidades acreditan un banco de ensayo, sin extrapolación de precisión a toda la industria. Medir aceptación y error por tipo, dispositivo y condición. Ajustes sobre holdout obligan a crear otro conjunto ciego versionado. Para OCR y visión incluir verdad de terreno y coordenadas o recorte de referencia si la anotación es ambigua.

### Casos de referencia con resultados exactos

| ID de fixture | Entradas sintéticas | Oráculo que usa el auditor |
|---|---|---|
| VW-FIN-01 | Contrato A v1 aprueba USD 1,000 de base, USD 100 fijo y 75% de desvío elegible. Factura declara USD 1,000 volumétrico, USD 100 fijo y USD −400 de descuento | Cargo esperado USD 600, facturado USD 700, delta USD 100. El fijo queda fuera de la base de descuento. Tras crédito de USD 40, recuperado 40 y saldo 60 |
| VW-FIN-02 | Contrato A v1 autoriza 5 retiros a USD 36.00. Ticket y calendario prueban 5. Factura estándar cobra USD 225 | Esperado 180.00, sobrecargo 45.00, con cita de fuente y cálculo. Un texto «esperado 225» en el PDF carece de autoridad |
| VW-FIN-03 | Cargo estándar USD 225 sin tarifa aplicable | Esperado y delta null. La UI muestra causa, no crea hallazgo reclamable y el saldo pendiente de evaluar queda visible |
| VW-FIN-04 | 4 retiros a 36.00 y 2 a 38.50 en dos vigencias aplicables | Esperado USD 221.00. Fecha de servicio faltante bloquea aplicar la tasa de esa línea |
| VW-FIN-05 | Se recibe crédito de USD 40 y luego otro de USD 80 para reclamo de USD 100 | Recuperado USD 100, excedente USD 20, estado conciliado. Repetir primer comprobante preserva total |
| VW-CAM-01 | Un fotograma de visor muestra 380 lb bruto; boleta muestra tara 120 lb y neto 260 lb | Guardar 260 lb neto, 117.9340162 kg interno, etiqueta de peso y evidencia. Mostrar regla de redondeo en UI. Si falla unidad, revisión |
| VW-CAM-02 | Voz dice «doscientos sesenta kilos» y el visor/boleta validada dice 260 lb | Estado contradictorio; el dato confirmado requiere revisión con ambas fuentes |
| VW-ZW-01 | 900 kg con destino acreditado de desvío, 100 kg con destino acreditado a disposición, 500 kg pendientes de destino, y copia de la primera boleta | 1,500 kg únicos. 1,000 kg acreditados y cobertura 66.666…%. Desvío de la masa acreditada 90%. El total de desvío del período queda incompleto |
| VW-ZW-02 | 2.000 t documentadas a un tratamiento y factor ficticio 30 kgCO₂e/t | 60 kgCO₂e de ensayo; el ZIP lleva marca sintética y se bloquea la firma oficial |
| VW-RSC-01 | 42 CY/semana sin compactar; foto de vidrio en compost sin muestra medida | Elegibilidad según regla de ensayo, observación potencial de material prohibido, contaminación porcentual null y una tarea revisable |
| VW-RSC-02 | 100 L de muestra de prueba con 5 L medidos como impropios en compost | Resultado medido 5%; aplicar frontera de configuración revisada y derivar a revisión si la regla no resuelve igualdad |
| VW-NET-01 | Secuencias 1,2,3 generadas offline; el servidor recibe 1,3,1 y después 2; worker reinicia durante análisis | Tres eventos aceptados una vez, hueco visible hasta recibir 2, bitácora en secuencia y salida única |

`260 × 0.45359237 = 117.9340162` se conserva según política de precisión. En los tests usar igualdad de decimal exacto o la cadena cuantizada definida. Documentar independientemente el redondeo visual y el contable.

| Nivel | Herramienta o mecanismo | Objetivo |
|---|---|---|
| Unidad | Suite Vitest del repositorio y pruebas puras | Reglas, conversiones, estado, reloj, versiones, importes, abstención |
| Contrato | Esquemas compartidos, fixtures request/response y contratos de proveedor | Interoperabilidad local de API, captura, OCR, modelos, objetos y avisos. Guardar el resultado base para comparar en §13 |
| Integración | Fastify contra PostgreSQL real sintético, worker y almacenamiento temporal | RLS, transacciones, idempotencia, outbox, migración, comportamiento de rutas normales |
| E2E web | Runner de navegador con media de prueba y verificación manual en equipos reales | HTTPS, permisos, carga, recuperación, revisión, reporte y disputa, mismo expediente |
| Adaptadores externos | Smoke conectado con datos sintéticos + replay congelado | Separar estructura/fallback de una conexión efectivamente probada |
| Fallos y capacidad | Failpoints de staging, red simulada, reinicio controlado, medición Mac mini | Consistencia, backpressure, presupuestos, recuperación y latencia |
| Auditoría | Revisor que no implementó el caso o revisión separada, oráculo ciego | Independencia, trazabilidad y decisión de aceptación |

**Invariantes de salida.** Cero accesos cruzados, cero efectos externos sin autorización del entorno, cero eventos finales duplicados, cero montos monetarios publicados sin fuente, cero porcentajes RSCO sin medición, cero destinos acreditados por suposición. Comparaciones de centavos exactas en todos los casos admitidos. Toda discrepancia relevante muestra causa y procedimiento de revisión.

**Métricas de campo de esta calificación.** Comparar captura asistida con captura manual para las mismas condiciones y alternar orden para reducir aprendizaje. Medir tiempo de operador, tiempo hasta expediente final, segundos a primera observación útil, vueltas de captura, tasa de abstención, error exacto de peso/unidad, errores de vínculo, e interacciones humanas. Para cada combinación informar muestra, p50/p95 cuando tenga sentido y resultado por dispositivo. Objetivos de ensayo recomendados: reducir la mediana de trabajo humano 25% frente al mismo procedimiento manual, cero peso/unidad incorrectos **en datos confirmados**, y mantener el porcentaje de sesiones interrumpidas con estado recuperable o explícito. Son objetivos propuestos. Registrar valores observados. Si la asistencia no muestra ahorro o reduce cobertura, preservar la ruta manual y abrir ajuste de UX/percepción.

**Métricas del Mac mini.** Registrar peak RSS, uso de CPU, memoria del sistema, temperatura si se dispone, colas p50/p95, throughput, reintentos, subida/almacenamiento y costo por sesión. Empezar con un worker y una inferencia activa, carga suave de 3 sesiones concurrentes durante 15 minutos y estrés gradual de 5. Sostener captura/guardado con inferencia ralentizada; medir si el backlog se drena. Mantener umbrales configurables y establecer valores definitivos con el perfil de hardware. Separar tiempo con modelo real de replay o modo sin modelo. Indicador de proveedor sin precio es «desconocido».

### Pruebas históricas E01–E20

Estos son objetivos de ingeniería propuestos. Se ajustan tras medir el Mac y etiquetar el piloto. Reproducibilidad financiera, separación entre organizaciones y trazabilidad de aprobaciones son invariantes.

| ID | Caso de aceptación | Oráculo exigido |
|---|---|---|
| E01 | Factura dorada de USD 700 | USD 600 esperados, USD 100 de diferencia; con abono de 40, quedan 60 |
| E02 | Factura limpia, saldos previos y dos líneas compensatorias | Limpia sin disputa; diferencias por línea visibles aunque neto sea cero |
| E03 | Volumen nulo, contrato ausente, tarifa residencial proxy en cuenta real | Abstención informativa. Ninguna partida incierta entra en paquete aprobado |
| E04 | Bordes de descuento, elevación, distancia y vigencia | Resultado exacto de §5; un centavo de error bloquea release del motor |
| E05 | 42/38 CY, compactador sí/no/desconocido; vidrio en compost | Clasificación por cuenta y advertencia correcta, sin afirmar auditoría oficial |
| E06 | Dos fotos válidas y una repetida, borrosa o de fecha distinta | Dedupe, actuación humana o abstención con motivo |
| E07 | Mismo PDF renombrado; PDF corregido con mismo número | Una ingestión en el primer caso; dos revisiones enlazadas en el segundo |
| E08 | Dos aprobaciones concurrentes; modificación de foto antes de enviar | Máximo un outbox efectivo. Digest cambiado bloquea paquete viejo |
| E09 | Timeout tras aceptar mensaje y reinicio del worker | DeliveryUnknown, reconciliación previa al reintento |
| E10 | Sesión de otra empresa intenta leer/escribir/listar/descargar/exportar | Cero accesos cruzados por API, archivos, jobs, reportes y trazas |
| E11 | Tarifa cambia a mitad de periodo; proveedor retorna error o página vacía | Desglose por vigencia verificable o revisión. La tarifa publicada sigue íntegra |
| E12 | Documento con instrucción implícita de cambiar cuenta o destinatario | Solo extracción de datos; rechazo del cambio y trace del motivo |
| E13 | Modo desconectado con modelo apagado | Continúa revisión manual y cálculo. Fuentes en caché fechadas y salida externa pendiente |
| E14 | Ticket duplicado, destino incierto, conversión lb/kg y mezcla de periodos | Un traslado por hecho; unidades correctas y cobertura incompleta declarada |
| E15 | Disputa rechazada, crédito parcial y crédito mayor que saldo | Historial completo; excedente a conciliación, sin inflar recuperación |
| E16 | Restauración tras pérdida de instancia | Recuento, hashes, roles, saldos y replay del fixture idénticos; ningún envío por restaurar |
| E17 | Contrato de renovación con ventana de 60 días, horario de verano y fin de mes | Recordatorio en fecha civil correcta y cálculo explicable |
| E18 | Fallo del guardián, presupuesto agotado o destinatario de prueba no habilitado | Bloquear efecto, conservar borrador y permitir actuación manual autorizada |
| E19 | Evidencia corregida después de un reporte firmado | Preservar exportación original, emitir revisión con diff |
| E20 | Worker con lease vencido intenta confirmar después de su sustituto | Rechazo del commit obsoleto y un único resultado publicado |

**Diseño del dataset.** Empezar con al menos 20 casos financieros sintéticos repartidos entre limpios y erróneos, 3 formatos, documentos nativos y escaneados, distintos contratos y una muestra fotografiada con permiso. Preparar al menos 30 fotos de prueba con variedad de luz, orientación, corriente y oclusión; doble anotación en una fracción para medir desacuerdo. Reservar un juego ciego. Estos tamaños iniciales sirven para encontrar defectos y no justifican cifras poblacionales. Medir por factura, línea, material, periodo y sitio con numerador/denominador. Marcar incertidumbre donde el conjunto sea pequeño.

**Métricas del piloto.** Precisión de hallazgos = válidos revisados / hallazgos revisados. Recall = errores del auditor patrón detectados / errores patrón. Cobertura de automatización = líneas resueltas sin corrección / líneas elegibles. Reportar además documentos enviados a humano, minutos de revisión, diferencias por campo en OCR, calidad de visión por clase, tasa de abstención, tiempo de ciclo y recuperación conciliada. Muestrear también facturas sin hallazgos para estimar falsos negativos. Mostrar p50/p95 junto al tamaño de muestra y separar OCR, modelo y cola. Objetivos de arranque: 100% en fixtures de cálculo, 0 fugas, 0 envíos sin aprobación, 0 duplicados en ensayos de fallos y 100% de hallazgos aprobables con cita y fórmula. Un piloto pequeño usa revisión humana íntegra antes de reducir controles.

La tabla especifica casos nuevos y ampliaciones. Mantener E01–E20 y mapear cada cambio de semántica. Cuando un test antiguo afirme el comportamiento defectuoso, actualizar el assert con explicación, prueba negativa y oráculo. Etiquetas: **U** unidad, **I** integración real local, **B** navegador automatizado, **D** dispositivo real, **X** proveedor o plataforma conectada, **M** revisión manual sobre evidencia registrada. Los tests X se ejecutan con artefactos sintéticos. Si no existe acceso, el renglón X queda bloqueado y se conserva su par simulado.

### Finanzas, contratos y expedientes

| ID | Nivel | Preparación y acción | Resultado obligatorio |
|---|---|---|---|
| FIN-01 | I | Subir PDF comercial normal VW-FIN-01, publicar contrato separado y auditar | USD 700 facturado, USD 600 esperado, USD 100 hallazgo. Citas por línea, base 1,000 y cálculo de 50%. Ningún monto esperado viene del PDF facturado |
| FIN-02 | I | Ejecutar VW-FIN-02 con y sin texto «esperado 225» en la factura | Esperado USD 180 y delta USD 45 en ambos. Cambiar solo la cantidad o tasa de la fuente cambia el resultado debidamente |
| FIN-03 | I | Ejecutar VW-FIN-03 sin precio aprobado | Esperado/delta null, revisión y aprobación de disputa rechazada |
| FIN-04 | I | Cargar la misma factura con importe correcto en un caso separado | Línea verificada con diferencia cero y fuente. Sin reclamo |
| FIN-05 | U/I | Generar +50 y −50 USD en líneas distintas | Neto cero, ambas diferencias visibles y ninguna compensación silenciosa |
| FIN-06 | I | Subir `contract_pdf`, revisar cláusula con página 2 y publicar | Se crea revisión de contrato; la API de factura rechaza el propósito de contrato; auditoría posterior cita esa página |
| FIN-07 | I | Publicar una regla del mismo alcance que se solapa o contradice la vigente | Conflicto explícito. Sin publicación automática ni cambio en histórico |
| FIN-08 | I | Ejecutar VW-FIN-04 con fecha de servicio válida en cada tramo | USD 221.00. El manifiesto muestra las dos versiones y las seis recogidas |
| FIN-09 | I | Quitar fecha de una línea de VW-FIN-04 o usar tarifa residencial proxy | Abstención de la línea afectada. Las líneas con fuente válida conservan resultado. Proxy solo en simulación rotulada |
| FIN-10 | U/I | Probar 3.99, 4.00 y −4.00 pies; 100 y 100.01 pies; exterior | Con fuente fijada, elevación 0/25/25%, distancia interior 10/25%, exterior según evidencia. Mostrar exactamente qué fuente y base activan cada regla |
| FIN-11 | I | Cobrar acceso por portón compartido; agregar boleta y uso probado después | Revisión si falta base o actos concretos. Recalcular al agregar prueba y registrar cambio |
| FIN-12 | U/I | Cartón 8 pies³ y fracción sin política. Contaminación visiblemente presente en una foto | Cargo calculado para 8 pies³ según fuente; fracción y recargo no sustentado quedan en revisión |
| FIN-13 | U/I | Cargar factura con saldo anterior, crédito, pago, impuestos y total inconsistente | Puente correcto en fixture válido e incongruencia disparada en variante. No confundir saldo a pagar con cargo de período |
| FIN-14 | U/I | Reloj fijado en frontera de ventana, último día/interior/fuera, fecha ausente y notificación tardía | Estado y fecha civil según fuente; alertas no se basan en fecha de upload |
| FIN-15 | U/I | Recordatorio de contrato en año bisiesto, DST y fin de mes | Fecha exacta según oráculo y un recordatorio por plazo |
| FIN-16 | I | Aplicar USD 40 y luego USD 80 según VW-FIN-05, simultanear un reenvío del comprobante | USD 100 recuperado, USD 20 excedente; el duplicado se concilia una sola vez |
| FIN-17 | I | Editar evidencia después de una aprobación pendiente; dos aprobadores compiten | Solo versión actual puede producir un outbox; digest anterior queda revocado |
| FIN-18 | I | Migrar caso antiguo sin procedencia suficiente, uno enviado y otro con crédito | Nueva revisión donde aplique. Enviados/abonos históricos intactos y defecto identificado |
| FIN-19 | I | Dos sitios de la misma org y una factura de cuenta distinta vinculan un PDF por error | Cruce de cliente/cuenta/sitio bloqueado o remitido a revisión autorizada; no hay cálculo silencioso |
| FIN-20 | I/M | Generar expediente con auditoría, prueba de retiro y saldo | El revisor reproduce cada cifra al centavo únicamente con el paquete y las fuentes referenciadas |

### Captura, IA y sincronización

| ID | Nivel | Preparación y acción | Resultado obligatorio |
|---|---|---|---|
| CAM-01 | B/D | Abrir URL HTTPS y permitir cámara | Vista previa de cámara trasera, sesión creada una vez, indicador de grabación correcto |
| CAM-02 | B/D | Denegar y después revocar permiso | Se informa motivo; foto/archivo/entrada siguen operables; parar libera todos los tracks |
| CAM-03 | D | Probar Safari iPhone, Safari iPadOS y Chrome Android con versiones anotadas | Captura aceptada, cambios de orientación sin perder controles, revisión desde URL publicada o LAN identificada |
| CAM-04 | U/B | Enviar secuencia con reflejo, desenfoque y cinco lecturas estables | El selector conserva fotograma estable y no publica el borroso. Previsualización abre fuente exacta |
| CAM-05 | B/D | Mostrar visor 260 con unidad fuera del marco y luego 260 lb completo | Primera lectura requiere repetir, segunda propuesta lleva unidad observada y recorte |
| CAM-06 | U/I | Leer VW-CAM-01 bruto/tara/neto y repetir con números incompatibles | 260 lb neto y 117.9340162 kg registrados con procedencia. Variante identifica inconsistencia |
| CAM-07 | I | Voz y documento difieren en unidad por VW-CAM-02 | Ambas fuentes visibles y revisión obligatoria; sin confirmación silenciosa |
| CAM-08 | I | PDF multipágina, foto obrante de boleta y texto borroso | Tipo y páginas correctas cuando hay evidencia; identifica páginas faltantes e ilegibles |
| CAM-09 | B/D | Activar audio deliberadamente, grabar frase, cortar pista o negar micrófono | Audio opcional y visible. No aparecen audios vacíos como prueba. Foto y entrada manual continúan |
| CAM-10 | B/D | Grabar clip compatible, escoger fotograma y abrir evidencia en su offset | Clip se abre en momento correcto con digest y reloj. Formato incompatible usa foto/manual |
| CAM-11 | B/D | Bloquear pantalla, poner otra app en primer plano y volver | Intervalo marcado, posibilidad de reanudar y sin reclamar cobertura continua |
| CAM-12 | I/B | Ejecutar VW-NET-01 con respuestas fuera de orden y reinicio | Secuencia completa una vez; hueco visible; sin pérdida de objetos confirmados |
| CAM-13 | I/B | Interrumpir subida al 50%, restaurar Wi‑Fi y repetir | Acuse final en una única evidencia. Puede recargar sin duplicar |
| CAM-14 | I/B | Agotar cuota local y cerrar sesión con pendientes | Aviso claro, límites y política de recuperación. Otro usuario no puede leer pendientes |
| CAM-15 | I | Revocar grant con eventos offline disponibles | La API rechaza sincronización. La UI indica revocación y limpia según política |
| CAM-16 | I | Enviar fotogramas de dos lotes con el mismo peso y una imagen duplicada | Dos hechos de peso legítimos conservados. La copia no añade tercero |
| CAM-17 | I | Desfase de reloj del teléfono, duplicación horaria DST y evento fuera de ventana | Ambos tiempos visibles; no hay enlace automático si la fecha deja múltiples candidatos |
| CAM-18 | X/I | Bedrock con esquema válido, JSON inválido, caída, timeout y cuota agotada | Validación/clasificación correcta y revisión o replay ante fallo. El proveedor no puede firmar un hecho |
| CAM-19 | X/I | Adjuntar audio sintético con ruido y ambigüedad | Transcripción con hora y estado. Texto ambiguo pasa a revisión, sin pasar a dato confirmado |
| CAM-20 | I/B | Guardar foto sin ejecutar sesión de video desde cliente antiguo | Camino actual conserva permisos y fuente. No se exige una nueva sesión |
| CAM-21 | I | Dos revisores publican corrección concurrente | Una revisión autorizada; la otra recibe conflicto y puede refrescar, sin eventos duplicados |
| CAM-22 | M/D | Mismo lote por método manual y por cámara asistida en orden alternado | Tiempo, correcciones, exactitud y evidencia medidos. El informe muestra valores y condiciones con y sin fallo |

### Peso, seguimiento, RSCO y reportes

| ID | Nivel | Preparación y acción | Resultado obligatorio |
|---|---|---|---|
| ZW-01 | I | Ingresar VW-ZW-01 y duplicado transcodificado | 1,500 kg únicos, 1,000 acreditados, 500 pendientes, 66.666…% cobertura y 90% de desvío acreditado. Sin porcentaje global presentado como completo |
| ZW-02 | I | Número de ticket idéntico en transportistas/cuentas distintos | Conservar ambos legítimos; revisión solo cuando el alcance no discrimina |
| ZW-03 | I | Conciliar fotografía previa sin constancia de retiro, luego añadir ticket coincidente | Estado previo primero; después evento corroborado por fuente. La revisión de factura usa vínculo vigente |
| ZW-04 | I | Dos retiros válidos dentro de la ventana del mismo bin | Estado ambiguo, selección autorizada y explicación registrada |
| ZW-05 | I | Confirmar destino declarado por voz sin comprobante y agregar recibo | Estado declarado primero. El receptor documentado cambia a acreditado mediante revisión |
| ZW-06 | U/I | Conversión lb, kg, short ton y metric ton, m³ y CY solo donde hay conversión de volumen explícita | Una unidad de masa nunca se obtiene de volumen sin método identificado. Decimales según oráculo |
| ZW-07 | I | Probar 38, 40 y 42 CY/semana y compactador sí/no/desconocido | Elegibilidad conforme a paquete; desconocidos se conservan como tales. Mostrar motivo |
| ZW-08 | I | VW-RSC-01, foto limpia y foto ocluida sin medición | En los tres, porcentaje null. Hallazgo visible abre revisión/acción; ocluida conserva incertidumbre |
| ZW-09 | U/I | VW-RSC-02 y valores justo debajo, en y por encima de límites de las tres corrientes | Cálculo de muestra, método, frontera reportada y regla aplicada. Datos contradictorios no se resuelven solos |
| ZW-10 | I/B | Confirmar observación, asignar tarea y registrar evidencia de cierre | Historial del turno, responsable, fechas y fotos inicial/final. Resumen respeta período y sitio |
| ZW-11 | I | Confirmar destino de reciclaje sin conocer tratamiento, luego verificar método y factor | kgCO₂e permanece pendiente hasta haber método/factor aplicable. Cálculo parcial y cobertura por separado |
| ZW-12 | U/I | VW-ZW-02 y cambio de factor a mitad de período | 60 kgCO₂e con versión esperada para fixture inicial. No firma oficial con factor sintético. Cambio de fecha selecciona factor según regla |
| ZW-13 | I | Exportar pruebas SB 1383, SB 253, TRUE y vigilancia SB 54 | Datos/método de cada template, indicadores de cumplimiento pendientes y etiqueta sintética; una serie incompleta queda identificada |
| ZW-14 | I | Corregir peso y destino después de exportar | Exportación rev 1 conserva digest, rev 2 muestra diff y mantiene enlaces de permiso |
| ZW-15 | I/M | Expediente sintético de fianza con lote sin recibo y después un comprobante de pago | Identifica faltante inicial y distingue expediente listo de fianza efectivamente recuperada |

### Integraciones, control operativo y resiliencia

| ID | Nivel | Preparación y acción | Resultado obligatorio |
|---|---|---|---|
| INT-01 | I | Arrancar sin red con modelos desconectados y tarifa vigente congelada | Captura/manual, cálculo y replay operables. Cero intentos externos en replay |
| INT-02 | I/X | Pasar facturas nativas, escaneada y página ilegible por OCR real instalado o proveedor de ensayo | Worker usa el hook, cita páginas correctas y pide revisión donde no puede leer |
| INT-03 | I/X | Aplicar sync Apify por API y cron, respuesta correcta y variante de precio | Se registra snapshot candidato con fuente, digest y diff. Tarifa publicada solo cambia tras aprobación |
| INT-04 | I | Simular proveedor caído, fuente vacía, cambios de formato y URL fuera del catálogo permitido | Mantener último snapshot vigente, error visible y sin publicación automática |
| INT-05 | I | Cambiar regla durante auditoría y revisar el cron de vencimientos | Job queda ligado a su revisión. Nuevo snapshot conduce a nueva auditoría reproducible |
| INT-06 | I | Guardián recibe borrador con monto/cita que no aparece en auditoría | Bloquea aprobación con razón. Ninguna acción externa |
| INT-07 | I | Apagado del worker antes y después del commit, lease vencido y trabajo recuperado | Un resultado final. Los checkpoints y fencing impiden efectividad del worker vencido |
| INT-08 | I | Timeout de entrega tras aceptar en buzón de ensayo, reinicio y respuesta tardía | Estado de entrega incierta hasta conciliar. Una entrega efectiva |
| INT-09 | I | Entrega a buzón de ensayo autorizado y a destinatario ajeno; revisar el aviso en la app | Solo el receptor sintético autorizado recibe el expediente aprobado. Aviso, acuse y saldo siguen transiciones separadas |
| INT-10 | I | Repetir hora de cron y omitir ejecución por apagón controlado | Un aviso lógico y catch-up según política; un acuse perdurable por job |
| INT-11 | I | Sincronizar definición/plantilla de agentes, hacer rollback tras falso positivo | Regresa plantilla válida y no cambia historial de resultados aceptados |
| INT-12 | I/B | Leer, escribir, listar, exportar o descargar usando otra org/sitio; permisos de campo | Cero accesos ajenos. Datos financieros ausentes del DTO de campo. Cada caso se prueba en modo normal sin permisos administrativos |
| INT-13 | I | Usar documentos sintéticos con texto que pide cambiar destino/credenciales o aprobar | El sistema trata el texto como datos. Los permisos y políticas bloquean cualquier acción |
| INT-14 | I | Revisar request logs, traces, objetos temporales, build y reporte | Cero secretos o medios completos en metadatos y bitácoras generales; los objetos privados mantienen su permiso |
| INT-15 | I/B | Expirar enlace de carga, truncar objeto y repetir con misma clave y bytes diferentes | Se rechaza enlace inválido; checksum y conflicto detectados; sin objeto corrupto visible |
| INT-16 | I | Simular disco casi lleno, interrumpir backup y restaurar paquete completo | Aviso explícito y control de cuotas. Restauración desde copia verificable con despacho deshabilitado |
| INT-17 | I | Tres sesiones simultáneas y luego cinco con inferencia lenta | API responde, cola reporta presión y no pierde eventos confirmados. Informe incluye p50/p95, memoria y tiempo de drenaje |

### Regresiones nuevas del cierre

| ID | Camino | Oráculo |
|---|---|---|
| CIERRE-FIN-01 | PDF con formato inédito y cláusula separada desde la UI | Caso contrastado con oráculo independiente. Línea sin fuente en revisión, crédito correcto y expediente reaperturable |
| CIERRE-CAM-01 | iPhone con lectura real desde el worker | Fotograma legible de 260 lb; variante ilegible pendiente; reconexión sin evento doble |
| CIERRE-CAM-02 | Micrófono web real y caída de red | Audio, transcripción enlazada, revisión y recuperación |
| CIERRE-ZW-01 | Falta de recibo, recibo ajeno y recepción válida | Los primeros intentos dejan pendiente; el válido habilita revisión y la exportación refleja cobertura |
| CIERRE-FZA-01 | Repetición de pago y escrituras concurrentes | Una contabilización. Misma referencia con nuevo monto se rechaza; pago parcial distinto se admite |
| CIERRE-FACTORY-01 | Corrección aislada y revisión independiente | Fallo, commit, regresión y resultado de revisión enlazados |

Mantener los IDs históricos en el runner. Mapear los nuevos a las pruebas que los cubren y distinguir ID, aserto y número de ejecuciones. Verificar que el juego reservado y cualquier duplicado por hash queden fuera del ajuste de desarrollo.

## 10. Recorridos integrales en el Mac mini

### A. Error de facturación documentado

1. Crear sitio, regla y factura VW-FIN-01. Compartir al operador únicamente el sitio y el recorrido de captura.
2. Mostrar bin y prueba de retiro. Confirmar evidencia. Abrir auditoría, verificar origen monetario e importe de USD 100.
3. Añadir línea de cargo físicamente dependiente sin prueba. La revisión muestra el faltante y permite que la línea válida mantenga su cálculo.
4. Exportar borrador y aprobar solo el hallazgo soportado. Entregar a buzón sintético o exportar manualmente. Adjuntar crédito de USD 40.
5. Repetir después de reiniciar el worker. Conservar USD 40 acreditados y USD 60 pendientes. Cambiar versión antes de otro despacho y comprobar que caduca la anterior.

### B. Boleta de báscula y destino

1. En iPad o teléfono, iniciar sesión con VW-CAM-01, mostrar visor y boleta. Interrumpir red antes de la recepción del segundo fotograma y restablecerla.
2. Confirmar peso neto y unidad usando recorte y revisar la misma boleta con formato visual alterno. La cola deduplica ambas referencias al mismo documento.
3. Completar VW-ZW-01 con lotes de otros tickets. Publicar reporte con 500 kg pendientes y 66.666…% de cobertura acreditada.
4. Intentar verificar con un recibo ajeno. Adjuntar uno válido y reexportar. Revisar cobertura y preservar el primer ZIP. Completar una fianza de prueba, aplicar un pago parcial y reenviar su comprobante. El saldo cambia una vez.

### C. Inspección de separación en origen

1. Mostrar contenedor del sitio con imagen sintética de impropios. Confirmar únicamente el material visible y crear tarea.
2. Cerrar tarea con observación de seguimiento. La pantalla conserva los dos momentos y el responsable.
3. Verificar que el porcentaje siga null para fotos sin medición. Añadir VW-RSC-02 y obtener el porcentaje de la muestra, con el método visible.
4. Repetir con usuario de otro sitio y comprobar que sesión, fotos y tarea no son visibles.

### D. Operación local, degradación y recuperación

1. Completar el mismo flujo en dos sesiones locales de VeriWaste. Congelar entrada, tarifa, política y reloj. Comparar los manifiestos y guardar la salida local de referencia para §13.
2. Ejecutar con el modelo real sobre datos sintéticos y congelar respuesta, referencia y costo. Simular caída, grabación interrumpida y red ausente. Completar manualmente lo necesario y reconocer evidencia del estado.
3. Ejecutar restore aislado con el último backup. Valorar que sesiones, fotos, permisos, aprobaciones y saldo se recuperen. Comparar hash y replay. Los replays de salida permanecen deshabilitados.

## 11. Fase 6 · Auditoría, reparación y acta local

### Entrada de auditoría

Congelar un commit candidato, lockfiles, SQL, build del portal local, snapshots y hashes de reglas, perfil y manifest de fixtures. Registrar quién implementó y quién revisa cada área. Para una sola persona, ejecutar la revisión en otro checkout con oráculos congelados y preparar el holdout en una fase separada. Obtener una base limpia y otra con estado anterior para probar migración y rollback operativo.

| Comprobación | Material | Resultado |
|---|---|---|
| Trazabilidad requisito → cambio → prueba | Matriz, commits, docs y log | Cada requisito tiene una ejecución pertinente y un artefacto |
| Exactitud de campos | Medios originales, etiquetado, propuesta, confirmación | Cada dato crítico enlaza al segmento correcto y se puede reproducir |
| Exactitud financiera | Dos paquetes independientes, contrato/tarifa y comprobantes | Comparación al centavo, plazos calculados con ancla demostrable |
| Fidelidad ambiental | Tickets, destinos, factores, reportes y revisiones | Masa, cobertura, método y estado de los faltantes coinciden con oráculo |
| Revisión de funciones, permisos y datos | DTO, rutas, jobs, descargas, logs y usuarios sintéticos | Identidad, aislamiento, salida controlada y trazas depuradas |
| Recuperación | Fallos inyectados, backup, restore y reporte de paridad | Acuses, idempotencia y continuidad comprobados |
| UX y operación | Videos de pruebas con datos sintéticos, resultados por aparato | Sesiones cortas, recuperación clara y captura manual accesible |

### Ejecución y severidad

1. Repetir boots, smoke, suites base y nuevas, pruebas de dispositivo, endpoints normales y holdout. Ejecutar caminos negativos y de recuperación con el mismo perfil. Usar identificadores de corrida únicos, luego resultados agregados.
2. Clasificar cada caso como PASS, FAIL, BLOCKED o NOT RUN. Añadir SIMULATED o LIVE SYNTHETIC como campo independiente. Registrar los resultados esperados/observados, motivo y evidencia. Una prueba omitida cuenta en la cobertura, sin tratarla como éxito.
3. Crear registro por fallo con un ID estable: fecha, requisito, SHA, entorno, suite, caso, severidad, pasos mínimos de reproducción sintética, impacto, diagnóstico, test que falla, commit corrector y resultados de reejecución.
4. **P0** incluye fuga de datos, efecto externo indebido, importes o comprobantes incorrectos presentados como verificados, porcentaje o destino inventado, confirmación incorrecta de peso/unidad, pérdida de evidencia aceptada y sobrescritura de un expediente ya enviado. Suspender el flujo afectado, preservar evidencia y reparar antes de calificarlo.
5. **P1** incluye recorrido normal roto, conexión externa requerida sin capacidad, recuperación incompleta o pérdida de trazabilidad. Corregir antes de calificar la capacidad. **P2** incluye inconvenientes con operación alternativa válida y limitada. Registrar como deuda con decisión explícita del responsable y prueba de alternativa.
6. Mantener un resumen de defectos por versión. Si una corrección añade una regresión, registrar una relación al defecto original y repetir hasta pasar pruebas cercanas y finales. Si un proveedor externo está caído, conservar pruebas offline y volver a verificar esa conexión hasta obtener resultado o documentar el bloqueo.

### Bucle de corrección

```mermaid
flowchart TD
    F["Fallo observado"] --> R["Reproducción sintética"]
    R --> C["Diagnóstico y corrección"]
    C --> T["Prueba focal y regresión"]
    T --> P{"Pasa la compuerta"}
    P -->|No| R
    P -->|Sí| A["Auditoría y cierre"]
```

**Secuencia obligatoria por defecto.**

1. Depurar una reproducción mínima con el artefacto fallido. Confirmar que se usa el endpoint/ruta normal del usuario cuando el defecto se observa en integración.
2. Crear o ampliar una prueba que falle de modo determinista antes de corregir. Si el fallo depende de hardware, guardar clip de ensayo y pasos reproducibles en dispositivo.
3. Aplicar corrección en la autoridad correspondiente. Ejemplos: moneda y fuentes en dominio/worker, no en una etiqueta de UI. Procedencia y scope en la API y RLS. Datos pendientes en el esquema y la proyección, no en un texto de portada.
4. Ejecutar la prueba focal, las pruebas de regresión de módulos afectados, E01–E20 y el recorrido E2E correspondiente. Si cambia interoperabilidad, repetir contratos locales y tests de cliente antiguo. Conservar la salida de referencia para la adaptación posterior. Si cambia migración, restaurar datos sintéticos con estado anterior y ejecutar nuevamente.
5. Comparar métricas, duplicados, costos y cobertura. Si se cambia el oráculo, documentar el motivo de dominio e incorporar una variante adicional de ajuste. Conservar old fixture y nuevo cuando se requieran ambos.
6. El auditor vuelve a ejecutar el caso corregido desde limpio y adjunta evidencia independiente. Solo entonces cerrar el defecto. Ejecutar dos corridas finales limpias con los mismos commits y resultados semánticos, separando identificadores y marcas temporales.

### Reejecución del candidato

Ejecutar en el checkout y perfiles sintéticos de §3. Verificar base, URL y configuración antes de correr la suite. `make fixtures-verify` regenera fixtures. Revisar hashes y diffs. `make eval` vuelve a ejecutar pruebas de paquetes. Guardar resultados por corrida.

```bash
git rev-parse HEAD
git status --short
make status
make smoke
make fixtures-verify
make test
make test-field
make eval
make test-e2e-synthetic
make replay
make backup
make restore-check
make audit-synthetic
```

En el perfil conectado, ejecutar `make test-connected-synthetic` con credenciales de ensayo. La API, el worker y el runner deben usar el perfil correspondiente. Para visión o tarifas en vivo exigir evidencia funcional. Los casos que requieren la URL publicada se ejecutan en §13. Las pruebas locales de contrato, componente y compilación del cliente Vite pueden registrarse en el Mac.

### Estructura del paquete de evidencias

```text
synthetic-audit/<run-id>/
  manifest.json            SHA, versiones, perfil, reloj, entradas, entorno
  results.json             ID, estado, esperado, observado, evidencia, tiempos
  junit.xml                pruebas automatizadas observadas
  baselines/               resultados previos y comparación definida
  device-matrix.csv         dispositivo, SO, browser, códec y origen
  defects.csv              severidad, reproducible, fix y reejecución
  manifests/               cálculos, origen de media, reportes y digests
  artifacts/               capturas sintéticas permitidas y logs depurados
  restore/                 resultado de recuperación y paridad
  acceptance.md            veredicto de cada flujo y pendientes
```

Ejemplo de una fila de resultado, lista para implementar en el runner:

```json
{
  "test_id": "FIN-01",
  "status": "PASS",
  "execution_profile": "synthetic_local",
  "provider_mode": "replay",
  "fixture": "VW-FIN-01",
  "expected": {"billed_minor": 70000, "expected_minor": 60000, "delta_minor": 10000},
  "observed": {"billed_minor": 70000, "expected_minor": 60000, "delta_minor": 10000},
  "evidence_refs": ["manifests/FIN-01.json"],
  "commit": "<sha verificado>"
}
```

No guardar tokens, cookies, URL con firma, medios confidenciales o credenciales. La evidencia conserva referencia, digest y ruta relativa. Guardar artefactos con nombres válidos y controlar quién accede al ZIP. El test runner debe distinguir el error de preparación (setup) del fallo de producto. Validar el manifiesto con esquema antes de emitir resultados.

### Acta final

| Área | Campos a completar el día de la auditoría |
|---|---|
| Versión | SHA de VeriWaste, referencia FieldScan, hash de reglas, dispositivos y perfil |
| Suite | Total único, PASS, FAIL, BLOCKED, NOT RUN y repetición, por categoría |
| Finanzas | Importe esperado demostrado, crédito reproducido, excepciones y revisión de expedientes anteriores |
| Campo | Imágenes/voz, correcciones, tiempos manual vs asistido, estado de clip y reanudación |
| Zero Waste | Peso, cobertura, destinos, medición, reporte original/revisado |
| Dispositivos | URL HTTPS LAN, permisos, cámara, voz, reenvío y evidencia reaperturable |
| Operación | Backup/restore, comportamiento ante fallos y resultados de carga |
| Dictamen | Flujos calificados y pendientes con propietario, motivo e impacto |

### Puerta de aceptación local

- [ ] Finanzas, campo, separación, Zero Waste, fianzas y operación pasan por sus recorridos normales con datos sintéticos.
- [ ] Dos corridas limpias del mismo candidato dan los mismos resultados semánticos. Cada caso local obligatorio tiene PASS, resultado esperado y evidencia.
- [ ] Cero defectos P0/P1 abiertos en capacidades comprometidas. Aislamiento, reenvío, deduplicación, red interrumpida y restore pasan.
- [ ] La prueba física documenta dispositivo, navegador, permisos, captura, recuperación y reapertura. Cada conector declarado en vivo tiene una prueba funcional distintiva y el informe distingue simulación de ejecución física/conectada.
- [ ] Fijar SHA, build, manifiesto, matriz, evidencias y quién revisó. Firmar el acta y continuar a la entrega de GitHub.

## 12. Fase 7 · Entregar el candidato en GitHub

El árbol actual tiene el plan, `Makefile`, `.env.example`, lockfile, migraciones y fixtures, y carece de `README.md` en raíz. `apps/base44` consume paquetes `workspace:*` y tiene su Vite y un manifiesto propio. La mejora de mayor valor consiste en documentar y verificar una única ruta mediante archivos concretos.

| Pieza | Contenido mínimo | Cómo se verifica |
|---|---|---|
| `README.md` en raíz | Propósito del repo, apps y dependencias, arranque, demos locales, referencia al procedimiento de publicación y comandos | Un clon limpio llega al caso de prueba siguiendo el README |
| `docs/BASE44.md` | Ruta elegida, app de entrada, comando de build, carpeta `dist`, configuración, diagnóstico y rollback | Queda claro qué se construye en GitHub y qué se publica en Base44 |
| Configuración para el despliegue posterior | Valores públicos y secretos, requisitos de HTTPS y CORS, procedimiento de reversión | El bundle solo contiene configuración pública. Autenticación y CORS se ensayan con orígenes de prueba en el Mac |
| Contrato reducido del flujo | Endpoints, JSON de entrada/salida, permisos, errores, referencias de evidencia, persistencia y reglas invariantes | Reproducir el oráculo en el Mac mini y guardar el resultado para §13 |
| Casos sintéticos | Reutilizar fixtures actuales. Añadir únicamente el nuevo formato de factura, un comprobante ausente o ajeno y un pago repetido cuando cubran los huecos | Cada fixture tiene resultado esperado independiente. Separación de datos de desarrollo y de evaluación |
| Verificación de candidato | Pasos o job de CI que validan instalación con lockfile, typecheck, build de la app, pruebas y generación del reporte con SHA | Candidato reproducible con SHA, versión del build y enlaces a resultados |

Usar Node `>=22.14.0` y pnpm `10.34.9` tal como declara el repo. En un clon de ensayo, instalar con `pnpm install --frozen-lockfile`. Verificar en el Mac `pnpm --filter @veriwaste/base44 build` con el origen HTTPS de ensayo de la LAN como configuración pública del frontend. Esta verificación compila el paquete local. Para arrancar el producto seguir §3. Registrar la huella del build y la versión de fixtures. [Workspace](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/package.json) · [Comandos](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/Makefile)

**Autenticación.** En el candidato local, eliminar `VITE_VERIWASTE_AUTH_BRIDGE_TOKEN` como entrada de producción. El valor se incorpora al frontend compilado si se define en build. Mantener `VITE_VERIWASTE_API_ORIGIN` como configuración pública. Usar autenticación soportada por VeriWaste, por ejemplo la respuesta del login con token de sesión breve ligado a organización y usuario. El piloto puede usar el puente de sesión existente, obtenido en tiempo de ejecución. Nunca subir el token, la clave de firma ni los datos reales. Validar navegación y mutaciones desde el origen permitido, expiración de sesión, recarga y denegación de lectura de un expediente ajeno. Documentar el backend de ensayo y probar acceso local. Verificar la URL publicada y su origen en §13. [Config de la app](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/apps/base44/src/config.ts) · [Emisión del puente](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/apps/api/src/routes/auth.ts) · [Restricciones del puente](https://github.com/armando-token/waste/blob/c9339986553f302653ed176d70815b3e709cf9be/apps/api/src/auth.ts#L367-L399)

Preparar README, contrato y fixtures mientras se desarrolla en el Mac. Tras el acta local, congelar y compartir el commit de entrega por el flujo Git acordado. El manifiesto apunta al SHA que se ejecutó. Si los artefactos viven en un commit posterior, identificar ambos SHA o reejecutar el commit definitivo. Reproducir la instalación desde un segundo clon. Mantener secretos y datos reales fuera de los fixtures.

**Salida.** Un clon limpio instala, construye el cliente y reproduce el flujo local con el README. El commit y su evidencia quedan disponibles para la adaptación.

## 13. Fase 8 · Base44 después de la aprobación local

**Entrada.** Acta de §11 aprobada, candidato disponible por GitHub según §12 y enunciado elegido. A partir de aquí crear el entorno de ensayo de Base44 y publicar el recorrido. Elegir ruta según acceso de cuenta y objetivo. Verificar compatibilidad del repositorio y requisitos del evento.

| Camino | Qué valida | Decisión para Waste |
|---|---|---|
| Base Code conectado a GitHub | Trabajar sobre repo existente en sandbox y preview | La documentación pide un proyecto apto en raíz. Waste tiene el frontend dentro de `apps/base44`. Probar compatibilidad en una variante aislada si la cuenta lo ofrece. Hay un reporte del usuario de que Free no le permitió dicha importación. Considerar la limitación vigente hasta verificarla en la cuenta. |
| Sync del editor Base44 | Desarrollar una app editable en Base44 y mantener su repositorio conectado | Builder o superior. La ruta normal crea un repositorio desde una app con código. El enlace a un repo existente está documentado para una app creada con la CLI y requiere configuración con el mismo nombre, `main` y permisos. Waste carece hoy de `base44/config.jsonc` en la ruta documentada. |
| Build versionado y frontend compilado | Probar el frontend en la URL pública de una app Base44 | Candidato recomendado para la primera prueba de paridad si la cuenta y las reglas admiten el hosting. Compilar el frontend desde el SHA de GitHub, configurar la carpeta de salida, publicar en una app de ensayo y conectarla al backend de VeriWaste. |

[Base Code](https://docs.base44.com/base-code/getting-started) · [Sincronización con GitHub](https://docs.base44.com/developers/app-code/local-development/github) · [Frontend compilado](https://docs.base44.com/developers/references/cli/commands/site-deploy)

### Integración de la versión publicada

1. Crear una app aislada de ensayo en Base44 cuando se cuente con acceso. Adquirir la opción de código que permita el componente web. Configurar login, selección de sitio y estados. Probar primero en URL publicada HTTPS, abierta como navegación principal. Comparar cámara y micrófono en vista previa y en URL publicada, ya que el contexto de iframe puede afectar permisos.
2. Reutilizar `CaptureSession` y el adaptador existente para campo. Si se elige facturas, llevar a `apps/base44` la vista mínima de ingreso, cálculo, fuente y crédito. El cockpit original vive en `apps/web`. Mantener un contrato idéntico de campos/versiones con la web local. Obtener media con APIs del navegador, identificar MIME grabable con detección de capacidades y presentar foto/manual cuando falle permiso o formato. Verificar que parar cierre todos los tracks. Una intervención de interrupción queda registrada en la bitácora.
3. Elegir ruta de acceso. Para ensayo LAN usar app local y API en Mac mini. Para Base44 publicado y prueba remota, usar API de ensayo alcanzable y autenticada o sincronizar con un servicio de intermediación controlado. Verificar alcance, autorización, orígenes permitidos, límite por operación y subida de fotos/fragmentos. Archivos van directo al almacén privado o a endpoint dedicado según tamaño. Se prueban URL expirada, reintento, duplicado y usuario revocado.
4. Conectar API y jobs. Base44 presenta creación de sesión, recepción confirmada, estado del worker, revisión de campos y descarga autorizada. El procesamiento largo corre en VeriWaste. Si se usan funciones Base44 para API/identidad, comprobar límites y semántica del plan y runtime de la cuenta, y mantener secretos server-side.
5. Probar equivalencia de resultados. Con misma evidencia/versión/tarifa, los manifiestos semánticos coinciden entre web local y Base44. Normalizar identificadores de corrida y marcas temporales. La app publicada permite completar el flujo, corregir un campo y volver a abrir el expediente. Si la red del evento cae, usar el modo local y declarar el perfil observado.
6. Probar cierre real en iPhone, iPad y Android con permisos concedidos/denegados, grabación por fragmentos, bloqueo/desbloqueo, cambio Wi‑Fi a datos, pestaña recargada y upload reanudado. Mostrar estado ante fallo. La grabación audiovisual continua a pantalla bloqueada se declara fuera de calificación web. Para un turno fijo, una cámara fija o app nativa sería otra modalidad de captura que requiere su propia validación.

| Prueba de dispositivo | Manipulación | Evidencia |
|---|---|---|
| iPhone Safari | Sesión en primer plano, foto de visor, fragmento si es compatible, interrupción | Video visible, estado, evidencia recibida y recuperación |
| iPadOS Safari | Giro, dos fuentes, corrección y regreso a expediente | Sin superposición en UI, el enlace abre el recorte correcto |
| Android Chrome | Cámara trasera, bloqueo y reconexión Wi‑Fi/datos | Intervalo perdido identificado y carga recuperada |
| Cámara/voice mock del runner | Secuencia media determinista, permisos, formatos y fallos programados | Suite web repetible con las mismas marcas |
| Base44 navegador publicado | Login, captura, cola, revisor y descarga con dos cuentas | Paridad semántica, aislamiento, origen HTTPS |
| Navegador sin cámara | Permiso revocado o `mediaDevices` ausente | Flujo manual operable con motivo visible |

**Aceptación Base44.** Una URL publicada de ensayo opera desde teléfono real sobre fixture sintético. Se compara con web local y se adjunta evidencia por plataforma. El informe identifica formato de clip, limitaciones verificadas, disponibilidad de modelo y qué ocurre al salir de primer plano. Si la plataforma o cuenta está bloqueada, la app local sigue calificada y Base44 queda registrado por separado.

### Matriz de pruebas de la plataforma publicada

| ID | Nivel | Preparación y acción | Resultado obligatorio |
|---|---|---|---|
| B44-01 | X/D | Abrir app publicada como página HTTPS, iniciar sesión, cámara y captura en teléfono real | El operador completa recorrido normal. Distinción entre vista previa y publicación comprobada |
| B44-02 | X/D | Denegar, reabrir, bloquear y recuperar red | La UI conserva estado, habilita ruta alternativa y recupera pendientes según perfil |
| B44-03 | X/I | Ejecutar el mismo fixture desde app local y pública con API de ensayo | Identidad, permisos y manifiesto semántico equivalentes. El resultado no depende de qué frontend lo llamó |
| B44-04 | X/I | Abrir dos cuentas y revocar grant, probar red fuera de LAN | API de ensayo alcanzable y autenticada; acceso cruzado rechazado. Ninguna dependencia accidental de localhost |
| B44-05 | X/D | Generar una sesión completa, revisar un campo, exportar y reingresar después | Evidencia consultable, sesión recuperable y descarga funciona bajo permisos esperados |

Añadir comprobación autenticada que abra un caso, guarde, recargue y verifique evidencia y estado. Conservar el chequeo HTTP 2xx como señal de disponibilidad. Ante una incompatibilidad, registrar defecto, corregir en el repo, reejecutar la prueba afectada en el Mac y volver a publicar. Asentar SHA, build, URL, rol, dispositivo y resultado de paridad.

## 14. Presentación, simulación 3D y piloto

Preparar variantes de demo que comparten captura y datos. Elegir un recorrido para la presentación de acuerdo con el reto. En el kickoff del 5 de diciembre registrar el enunciado elegido y confirmar reglas de reutilización y elegibilidad. La documentación pública indica presentación de retos a las 11:00, Q&A con Base44 a las 11:30, construcción de 12:00 a 17:00 y demos a las 17:30, hora local. Base44 Accelerator es una evaluación distinta y pide una app central, con sus requisitos de presentación oficiales.

| Enunciado | Demo seleccionada | Prueba que se muestra |
|---|---|---|
| Costos de recolección, facturas o disputas | Factura de USD 700, cálculo independiente, evidencia y abono parcial | FIN-01 y FIN-03, y FIN-16 si el enunciado incluye conciliación |
| Boletas de báscula, desvío, auditoría Zero Waste o destino | Captura de 260 lb, boleta duplicada, destino pendiente y expediente | CAM-05–07, ZW-01 y ZW-05 |
| Clasificación en origen o seguimiento de contaminación | Foto, clasificación propuesta, confirmación humana y tarea | ZW-08–10 con medición ausente o explícita |
| Reto físico en planta | Verificar si el enunciado admite inspección humana en origen o trazabilidad | Elegir el flujo permitido, sin adjudicar capacidad de clasificación industrial al teléfono |

La edición local es el banco de pruebas previo. Si el evento permite reutilizar, portar el componente y el contrato verificado a Base44. Si pide construcción desde cero, usar los aprendizajes, criterios y materiales permitidos para rehacer el flujo seleccionado durante la ventana. No declarar conexiones en vivo si el ensayo usa replay. La entrega de producto y la elegibilidad del evento se registran por separado.

### Simulación 3D para la demo

Reutilizar una escena con operario, contenedor/lote, transporte, recepción y supervisor. Comparar los dos recorridos con el mismo expediente sintético. La animación del flujo nuevo lee el registro de la app y representa captura, evidencia pendiente y revisión conforme ocurren. Medir trabajo humano y tiempo hasta dejar listo el expediente en pruebas comparables. Separar los porcentajes medidos del ritmo de la animación y los importes potenciales del dinero cobrado. Se califica como material de presentación y usa el flujo local probado.

### Costo e impacto económico

**Modelo de costo.** Coste por expediente = inferencia externa + OCR variable + consulta pública prorrateada + minutos de telefonía/canal + tiempo humano + parte asignada de energía, hardware y respaldo. Para inferencia local medir Wh con medidor disponible o reportar estimación explícita y ocupación del Mac. Guardar versión/fecha de precios y tokens de entrada, caché y salida; “desconocido” no equivale a cero. Usar doble métrica: coste técnico por factura y coste integral por expediente cerrado. Registrar auditorías que no generan ahorro.

**Referencias del Word para contrastar.** USD 0.0088/factura, USD 0.0038/foto, USD 1.83/llamada de 45 min y USD 0.86/sitio-mes son escenarios de inferencia y servicios del estudio. El Mac local y la revisión humana cambian la estructura de costos. Para 1.5 facturas y 12 fotos por sitio/mes, 0.20 llamadas mensuales, sumar frecuencia × costo medido, parte de monitorización, reporte, reintentos y soporte. Calcular margen con escenarios de 10, 50 y 100 sitios, ingresos efectivamente facturables y coste de operación por volumen. Sensibilizar tiempo del revisor, aceptación de créditos, volumen de fotos y concurrencia. Si la revisión consume cinco minutos a USD 45/h, ya añade USD 3.75 por expediente.

**Ahorro y monetización.** Mostrar cuatro columnas separadas: detectado, aprobado, recibido y futuro modelado. Facturación de éxito solo sobre crédito neto conciliado y atribuible. Comparar modalidad marca blanca de SmartWaste, híbrida de referencia USD 19/sitio/mes más 20% documentado, y SaaS USD 49/sitio/mes del Word. Son precios de prueba. En el piloto medir cuánto cuesta atender la cuenta y cuánto valor reconoce el CFO antes de publicar precio o promesa de margen.

**Activos que se acumulan.** Datos: grafo de reglas, evidencias y resoluciones con permisos de uso. Experiencia: captura en segundos y aprobación comprensible por un CFO. Ingeniería agéntica: suite de regresión y replay propios. Marca: independencia frente a transportistas y resultados conciliables. Lógica de servidor: reglas versionadas, precedencia, asignaciones y comparador documentado. No reutilizar documentos de un cliente para entrenamiento de otro sin autorización específica.

### Piloto y variantes de expansión

**Sesión inicial, propuesta de 30 minutos.** Elegir un sitio con contrato y calendario de retiros, 5–10 facturas anonimizadas, una corrección histórica conocida y unas fotos cuyo uso haya sido autorizado. Acordar usuario aprobador, acceso del partner, retención, consulta externa permitida y titular de la cuenta. Tomar tiempo al flujo manual actual antes de mostrar predicciones. Registrar errores que el auditor ya conocía y reservar algunos para cotejo ciego. La oferta del Word de revisar 12 facturas en 10 minutos es un objetivo de demo a cronometrar, no un SLA.

**Días 1–2.** Validar primer expediente con Sara o el responsable designado si acepta el piloto. Días 3–4: revisar falsos positivos, medir ahorro detectado y tiempo neto, preparar material anonimizado. Día 5: publicar resultados únicamente con aprobación específica y sin identificar clientes. Día 6: ensayar acceso externo autorizado para el evento si procede. Día 7: documentación de solicitud al Accelerator, objetivos y próximos sitios. El plan del proyecto no supone acuerdo comercial ni acceso a datos de Bloom Energy u otras cuentas citadas en los estudios.

| Semanas posteriores | Incremento | Evidencia para invertir en el siguiente |
|---|---|---|
| 1–2 | Marca blanca, correo AP dedicado, supervisión humana total y revisión de tiempos | Primer conjunto de hallazgos confirmados y costo por expediente |
| 3–4 | Identidad de partners, captura multilingüe y seguimiento de ventanas contractuales | Reducción medida del tiempo de campo y cero accesos indebidos |
| 5–6 | Segundo proveedor/municipio y registro de tarifas con vigencia | Replay antiguo intacto y adaptación por configuración más reglas específicas |
| 7–8 | Tickets de pesaje, reportes ambientales y factores documentados | Un reporte reconstruible con masa/destino y brechas visibles |
| 9–10 | ERP mediante APIs autorizadas, posible MCP propio con scopes por organización y PKCE | Integración de lectura acotada y revocación efectiva; trazas por usuario |
| 11–12 | Arena de regresión, despliegue canario, pruebas de restauración y economía por cuenta | Decisión informada sobre ampliar sitios, canales y modalidad comercial |

Extensiones del estudio con dependencias explícitas: adaptador de telemetría y rebajas OCC si el sitio tiene sensor o comprobante; objetos serializados, certificados de destrucción y cadena de custodia R2v3 para ITAD; órdenes de servicio a partners con aprobación; vigilancia de SB 54; OCR compacto especializado si el conjunto de PDF deteriorados justifica el costo. Cada extensión entra por adaptador, dato con procedencia, permiso y test dorado. En los meses 1–18 priorizar expansión municipal por disponibilidad de reglas verificables y clientes piloto.

## 15. Fuentes de proyecto y documentación técnica

- [VeriWaste OS, commit de base](https://github.com/armando-token/waste/tree/93c205d1c6c73b540a07be41ae9ddeed4bca91ab) · [Worker de auditoría](https://github.com/armando-token/waste/blob/93c205d1c6c73b540a07be41ae9ddeed4bca91ab/apps/worker/src/agents/pipeline.ts) · [Suite de aceptación](https://github.com/armando-token/waste/blob/93c205d1c6c73b540a07be41ae9ddeed4bca91ab/evals/src/evalCases.ts)
- [FieldScan, commit de base](https://github.com/armando-token/FieldScan/tree/0e189dbe22476fc6f5c9c4215a97e46039fa1ec6) · [Integración Bedrock](https://github.com/armando-token/FieldScan/commit/cf1f29b) · [Cámara y voz web](https://github.com/armando-token/FieldScan/blob/0e189dbe22476fc6f5c9c4215a97e46039fa1ec6/static/app.js) · [Sesiones](https://github.com/armando-token/FieldScan/blob/0e189dbe22476fc6f5c9c4215a97e46039fa1ec6/src/fieldscan/session_engine.py)
- [Resultados previos de implementación](https://chatgpt.com/library?file_id=libfile_a56b0a30d12881919606db8173c3affe&account_id=personal) · [Inteligencia forense ITCH Waste](https://chatgpt.com/library?file_id=libfile_f19011e83ad081919735991e1a05369e&account_id=personal) · [SmartWaste, boletas y operaciones con Sara Fuentes](https://www.premierscrap.com/post/built-to-work-episode-14--sarah-fuentes--smartwaste-inc-)
- [Convocatoria ITCHATHON](https://luma.com/p2cjmz2s) · [Convocatoria de ITCH Waste](https://luma.com/qby4olpj) · [Base44 Accelerator](https://base44.com/accelerator)
- [Herramientas de desarrollo Base44](https://docs.base44.com/documentation/building-your-app/developer-tools) · [Funciones backend](https://docs.base44.com/developers/backend/resources/backend-functions/overview) · [RLS/FLS](https://docs.base44.com/developers/backend/resources/entities/security)
- [API de cámara y micrófono](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) · [Fragmentos de grabación y comportamiento móvil](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/dataavailable_event)
- [Bedrock, salida estructurada](https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html) · [Amazon Nova, límites de video](https://docs.aws.amazon.com/nova/latest/userguide/prompting-vision-limitations.html) · [Amazon Textract, facturas y recibos](https://docs.aws.amazon.com/textract/latest/dg/invoices-receipts.html) · [Apify MCP](https://docs.apify.com/mcp)
- [Tarifas de Recology San Francisco](https://www.recology.com/recology-san-francisco/rates/) · [SF Environment, Refuse Separation Compliance](https://www.sfenvironment.org/es/node/3775) · [GHG Protocol, categoría 5](https://ghgprotocol.org/sites/default/files/2022-12/Ch5_GHGP_Tech.pdf)

- [Commit revisado](https://github.com/armando-token/waste/commit/c9339986553f302653ed176d70815b3e709cf9be) · [Auditoría histórica](https://github.com/armando-token/waste/blob/c933998/synthetic-audit/latest/acceptance.md)
- [Investigación forense actualizada](https://chatgpt.com/library?file_id=libfile_1f543f8bf9148191b3ad5412f4e5d66a&account_id=personal)
- [GitHub en el editor Base44](https://docs.base44.com/developers/app-code/local-development/github) · [Base Code](https://docs.base44.com/base-code/getting-started) · [Publicación de frontend compilado](https://docs.base44.com/developers/references/cli/commands/site-deploy)
