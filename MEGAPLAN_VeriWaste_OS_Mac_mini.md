# Megaplán de implementación de VeriWaste OS en Mac mini

**ITCHATHON · Especificación técnica v1.0 · 1 de diciembre de 2026 · San Francisco**

## 1. Producto y criterio de entrega

VeriWaste OS permite a SmartWaste demostrar cuánto debería pagar un sitio por la recolección, qué servicio recibió, qué diferencias justifican una disputa y cuánto recuperó efectivamente. La evidencia capturada en ese proceso también alimenta la supervisión de contaminación y los reportes Zero Waste. El primer entorno de desarrollo, demostración y piloto es el Mac mini. La adaptación a Base44 se decide después, una vez probado el sistema completo y conocido el reto del evento.

Una entrega local completa permite abrir la aplicación en el iPad, fotografiar un contenedor, procesar un contrato y una factura PDF, recuperar la fuente tarifaria aplicable, recalcular los cargos al centavo, confirmar o cuestionar un servicio, aprobar una disputa, verificar su entrega y conciliar un crédito. Un segundo usuario de otra empresa debe ser incapaz de leer ese caso, incluido su archivo adjunto, sus trazas y su exportación. Un tercero debe poder restaurar el sistema y reproducir el importe usando la misma revisión de los datos.

| Insumo del proyecto | Decisión que gobierna |
|---|---|
| Tecnología Agéntica y Proyecto ITCHATHON, especialmente pp. 12–29 | VeriWaste OS, cuatro vistas, ocho entidades raíz, verificación a tres bandas, supervisión de agentes, integración con fuentes públicas, ejecución con aprobación y piloto |
| Diagnóstico SmartWaste, Industria de Residuos | Vincular los tres problemas —clasificación en origen, facturas sin auditar y metas Zero Waste— mediante evidencia por sitio, turno y servicio. El diagnóstico identifica ausencia de peso por cliente y fragmentación entre transportistas |
| ZERO to RUNNING Software Factory | Inicializar, configurar y especializar una fábrica pequeña; herramientas acotadas y operador disponible en puntos de decisión |
| The Meta Software Factory | Un coordinador, un mantenedor de plantillas y un responsable por fábrica. Versionar especializaciones, ensayarlas y poder revertirlas |
| My 2027 PLAN to Become KING of AGENTIC Engineering | Supervisar agentes, medir coste y calidad, fortalecer datos, experiencia operativa, reputación y lógica de servidor |

El documento principal seleccionó el proyecto con 9.20/10 en su matriz y 99.7% en su simulación de pesos. Son resultados del estudio de selección. Los indicadores del producto se calcularán con las facturas, las correcciones y los créditos del piloto.

## 2. Alcance industrial y prioridades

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

El MVP local conserva la cuña financiera del estudio. El segundo incremento incorpora evidencia móvil y flujos de disputa; el tercero completa supervisión, exportaciones, fábrica y operación. Robótica de fajas, densímetros y básculas nuevas quedan fuera de la primera construcción. Un sitio con sensores existentes podrá aportar lecturas mediante el contrato de evidencia descrito más adelante.

## 3. Plataforma local y presupuesto de recursos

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
| Comunicaciones | Receptor SMTP de ensayo, registro de chat y simulador de voz; adaptadores reales opcionales | Distinción visible entre simulado, enviado, entregado y conciliado |
| Observabilidad | Spans en base local y panel; OTLP a Phoenix/Langfuse si se habilita | Seguir una factura desde ingestión hasta revisión sin exponer texto sensible |

**Tres perfiles.** Local desconectado después de la instalación, con modelos predescargados, OCR, snapshots firmados/importados, revisión manual y buzón de ensayo. Local conectado, con Apify y canales habilitados individualmente. Piloto, con base y credenciales separadas, salida por destinatario autorizado y restricciones de privacidad del cliente. Que la aplicación sea local no obliga a mandar fotos o facturas a un proveedor externo.

**Apple Silicon.** Detectar RAM y disco reales al instalar. En un M1 de 8 GB empezar con concurrencia de inferencia uno, modelo cuantizado pequeño, una página OCR cada vez y una imagen reducida por inferencia. Ejecutar llama.cpp u Ollama nativo para evaluar Metal. Guardar el original completo. Medir tiempo frío/caliente, páginas por minuto, memoria del modelo, contexto, swap y presión de memoria con 5 PDF y 10 fotos. Con presión sostenida, descargar el modelo entre tareas, bajar resolución/contexto o pasar a revisión manual. Las opciones cloud requieren autorización del sitio. No presentar latencia inferida como benchmark del equipo.

## 4. Repositorio y operación de desarrollo

| Directorio propuesto | Propietario lógico y contenido |
|---|---|
| apps/web | Intake, Audit Cockpit, Ledger, Agents Watching Agents, sesiones y formularios móviles |
| apps/api y apps/worker | Endpoints, autenticación y descargas; consumidores, leases, temporizadores y dispatch |
| packages/domain y packages/contracts | Money, unidades, calendarios, máquina de estados, DTO, JSON Schema y eventos versionados |
| packages/rules y config/rulesets | Recology SF, RSCO, contratos y marcos ESG con fuente y vigencia |
| packages/adapters | OCR, modelos, objetos locales, Apify, fuentes tarifarias, correo, WhatsApp y voz |
| packages/factory | Plantillas, registro de especializaciones, catálogo y manifiestos de permisos |
| db/migrations y ops/local | Esquema, políticas RLS, proxy HTTPS, configuración de servicios macOS, respaldo y restauración |
| fixtures/synthetic y evals | Dos organizaciones, contratos, PDF, fotos autorizadas, tickets de peso, resultados esperados y pruebas de replay |

1. Fijar versiones de Node LTS, gestor de paquetes, PostgreSQL, runtime ARM64 y OCR. Registrar versión de macOS, arquitectura, RAM y espacio. Verificar checksums de pesos descargados y licencias para piloto/comercialización.

2. Crear volúmenes separados para base, originales, staging y copias. Secretos en llavero del Mac o ficheros privados. Separar bases y prefijos para demo y piloto. Configurar nombre estable, CA de confianza local y acceso del iPad en Wi-Fi.

3. Implementar **make doctor**, **make bootstrap**, **make up**, **make migrate**, **make seed-demo**, **make smoke**, **make eval**, **make replay**, **make backup** y **make restore-check**. Son interfaces de operación que el repositorio deberá suministrar. La segunda ejecución de bootstrap/seed conserva datos existentes.

4. Publicar los assets del build en el proxy, mantener Postgres y endpoints de modelo en red interna. Distinguir readiness de liveness. Si falla Apify, readiness del núcleo sigue disponible y el panel indica cuándo se obtuvo la última tarifa.

5. Supervisar worker y API con launchd o políticas equivalentes del runtime. Ensayar reinicio del Mac y documentar si FileVault exige desbloqueo para reanudar el servicio. Definir aviso local si el worker lleva más de dos intervalos sin heartbeat.

6. Configuración mínima: APP_ORIGIN, DATABASE_URL, OBJECT_ROOT, RUN_PROFILE, LOCAL_MODEL_URL, MODEL_MANIFEST, TARIFF_BUNDLE, CHANNEL_MODE, ALLOWED_PUBLIC_HOSTS, MAX_JOB_COST_USD, ORG_DAILY_BUDGET_USD y zona America/Los_Angeles. Validar al arranque; una función opcional ausente debe mostrar cómo habilitarla.

## 5. Datos, segregación y cadena de custodia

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

## 6. Contratos de API y trabajo asíncrono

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

## 7. Motor de extracción documental y auditoría financiera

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

## 8. Captura móvil, verificación a tres bandas y RSCO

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

## 9. Inteligencia tarifaria y motor de conectores

Mantener un registro administrado de fuentes para Recology SF, SF Environment, CalRecycle y, si un contrato lo requiere, índices de combustible/diésel de DOE. Cada fuente especifica jurisdicción, tipo de servicio, frecuencia, parser, URL autorizada, última revisión y responsable. Apify recupera datos públicos. Contratos y facturas privadas entran por carga, reenvío de correo autorizado o API oficial.

1. El scheduler crea un job por fuente y periodo. Consultar herramientas disponibles del servidor MCP, fijar las necesarias para lectura, actor/versión y esquema; el Word propone rag-web-browser y web-fetch. Verificar disponibilidad real y limitar resultados, páginas, tiempo y gasto por ejecución.

2. Capturar documento original, URL final, fecha, cabeceras relevantes y SHA-256. Restringir redirecciones y tamaño. Si MCP cae, cargar copia verificada con fecha visible o importar manualmente; jamás atribuir “en vivo” al replay.

3. Parsear a reglas candidatas. Comparar cantidades, unidades, elegibilidad, fechas y cambios de texto contra el último aprobado. Una página sin cambios actualiza fecha de consulta sin crear otra tarifa.

4. Probar el candidato con el conjunto de casos del municipio. Un revisor independiente publica o rechaza el paquete. Un cambio retroactivo lista las auditorías potencialmente afectadas; cada recálculo produce nueva versión y notifica discrepancias.

5. El cron corre en el worker local. En una futura escala de más de 50 franquicias, usar schedules de plataforma y webhooks autenticados; almacenar external_run_id, deduplicar callbacks y revalidar ACL. El transporte MCP por sí solo no programa tareas. [Apify MCP](https://docs.apify.com/mcp)

## 10. Supervisión, aprobación y canales

Máquina de estados de disputa: draft → needs_evidence o ready → approved → queued → sent → acknowledged → credited_partial / credited_full / denied / withdrawn. Una transición a delivery_unknown abre reconciliación. Si cambian monto, fuente, destinatario o evidencia, revocar aprobación anterior, recalcular digest y regresar a revisión. Un rechazo del transportista conserva el motivo y permite preparar una nueva versión. Un job nocturno reconcilia pendientes con respuesta y documento contable.

**Paquete de disputa.** Resumen de una página con cuenta y periodo, tabla billed/expected/delta por renglón, fórmula y cláusula, página original, referencia al evento físico, anexos autorizados, importe total, contacto y petición concreta. El borrador del modelo solo recibe hechos tipados y citas permitidas. Un validador comprueba que cada monto y cada identificador aparezca en la salida determinista. El supervisor revisa evidencia y lenguaje. El permiso de envío exige además destinatario autorizado, validez de aprobación y saldo disponible.

**Reloj.** La ventana descrita por Recology se refiere a ajustes y notificación. No programar simplemente “fecha de emisión + 30 días” para toda factura. Registrar fecha del cargo/servicio, envío, acuse y base de cómputo. Señalar líneas que entran en zona de riesgo en menos de siete días, aun si faltan pruebas. Priorizar por importe verificable, tiempo y factibilidad. Una notificación duplicada lleva al mismo caso mediante clave estable.

**Canales locales.** Buzón de ensayo verificable, notificaciones dentro de la app y eventos de llamada con estados ringing, joined, transferred, ended y no_answer. En local conectado, habilitar correo real o WhatsApp solo con cuenta y consentimiento adecuados; confirmar proveedor, entrega, plantillas, coste y expiración. Mantener voz real desactivada por defecto hasta validar mandato, base aplicable y consentimiento previo cuando se requiera. Registrar política horaria y bloquear grabación por defecto. La prueba inicial es entre números del equipo con consentimiento previo. Press 1 se prueba como unión de un humano a la llamada; marcar la tecla no constituye aprobación financiera. [FCC 24-17](https://docs.fcc.gov/public/attachments/FCC-24-17A1.pdf) · [Base44, cambios de producto](https://docs.base44.com/changelog/product)

## 11. Libro Zero Waste y exportaciones auditables

| Proyección | Entradas | Salida y tratamiento de faltantes |
|---|---|---|
| SB 1383 | Orgánicos, servicio contratado, recogidas, educación, inspecciones; si corresponde, recuperación de alimentos y receptor | Índice por sitio y periodo. Aplicabilidad según tipo de generador y jurisdicción; mostrar obligaciones sin evidencia |
| SF RSCO / RSCOP | Grandes generadores, autoevaluaciones, notificaciones oficiales, acciones y ZWF | Serie de observaciones separada del expediente oficial. Adjuntar orden o auditoría municipal cuando exista |
| SB 253 / GHG categoría 5 | Masa por material, destino/tratamiento de terceros, año y factor con unidad y fuente | kgCO₂e = Σ(masa normalizada × factor compatible). Marcar método, incertidumbre y cobertura. Identificar si se reporta como proveedor o entidad obligada |
| TRUE v2 | Alcance de instalaciones, registros de doce meses, masa por corriente, destino y exclusiones según versión | Indicador ponderado por masa, referencia a tickets y metodología, faltantes y pasos pendientes de revisión. Los CY contratados no sustentan solos certificación |
| SB 54 y ampliaciones | Metadatos de envase/productor y fuentes normativas si el cliente los requiere | Vigilancia normativa versionada. Activar cálculos solo tras definir sujeto, unidades y obligación aplicable |

Ejemplo sintético de verificación ambiental: 600 kg reciclados, 300 kg compostados y 100 kg dispuestos, todos con destino acreditado en el mismo perímetro. Desvío por masa = 900/1,000 = 90%. Un segundo sitio sin tickets muestra cobertura incompleta y sin porcentaje certificado. Para un tratamiento con 2 t y factor ficticio de prueba 30 kgCO₂e/t, resultado esperado 60 kgCO₂e. Marcar el factor como sintético; impedir exportarlo como factor oficial. Evitar doble conteo si manifiesto, factura y ticket describen el mismo traslado.

**Formato.** ZIP por periodo con resumen legible, CSV de hechos y unidades, JSON de manifiesto, digests, reglas, metodología, cobertura y anexos permitidos. Enviar el mínimo de información necesario al destinatario. Congelar versión del reporte para reproducirlo; una corrección posterior genera revisión y un diff de totales. Incluir fecha, revisor y confirmación de destinatario antes de cualquier presentación externa. [GHG Protocol, categoría 5](https://ghgprotocol.org/sites/default/files/2022-12/Ch5_GHGP_Tech.pdf) · [CARB, SB 253](https://ww2.arb.ca.gov/2023-senate-bill-253-wiener-scott-climate-corporate-data-accountability-act-chaptered) · [TRUE, guía de datos](https://true.gbci.org/sites/default/files/resources/TRUE-Diversion-Data-Technical-Guidance_1.pdf)

## 12. Fábrica de software y agentes en producción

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

## 13. Cuatro pantallas y contratos de interacción

| Vista | Primera acción | Información y finalización |
|---|---|---|
| Intake & Upload, sustituto local del formulario Wix | Elegir sitio o escanear QR; cargar PDF, contrato o foto | Previsualizar, confirmar corriente/periodo, ver estado y corregir campos. Duplicado remite al caso anterior |
| Audit & 30-Day Recovery Cockpit | Abrir la partida con mayor valor en riesgo de vencer | Columnas cobrado, esperado, diferencia, evidencia y fecha base. Seleccionar hallazgos, inspeccionar originales y aprobar versión concreta |
| RSCO & Zero Waste Ledger | Elegir periodo, sitio y corriente | Diferenciar servicio contratado, registros de campo, peso y destinos. Abrir alertas, asignar acción, exportar cobertura y faltantes |
| Agents Watching Agents | Abrir el trace_id de la auditoría | Ver etapas, reglas/modelos, costo y decisión del Guardián; filtrar por demora, bloqueo o revisión y ejecutar replay autorizado |

Estados visuales obligatorios: vacío inicial con acción pertinente, carga parcial, pendiente de red, extraído, en revisión, vencimiento incierto, bloqueado por evidencia, canal simulado, enviado y crédito conciliado. Moneda y unidad siempre visibles. En el cockpit usar colores acompañados de texto; las etiquetas financieras principales son “posible”, “validado”, “reclamado” y “abonado”. Los valores de una cuenta demo llevan etiqueta persistente de escenario sintético.

## 14. Pruebas, métricas y umbrales de aceptación

Estos son objetivos de ingeniería propuestos. Se ajustan tras medir el Mac y etiquetar el piloto. Reproducibilidad financiera, separación entre organizaciones y trazabilidad de aprobaciones son invariantes.

| ID | Caso de aceptación | Oráculo exigido |
|---|---|---|
| E01 | Factura dorada de USD 700 | USD 600 esperados, USD 100 de diferencia; con abono de 40, quedan 60 |
| E02 | Factura limpia, saldos previos y dos líneas compensatorias | Limpia sin disputa; diferencias por línea visibles aunque neto sea cero |
| E03 | Volumen nulo, contrato ausente, tarifa residencial proxy en cuenta real | Abstención informativa. Ninguna partida incierta entra en paquete aprobado |
| E04 | Bordes de descuento, elevación, distancia y vigencia | Resultado exacto de §7; un centavo de error bloquea release del motor |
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
| E18 | Fallo del guardián, presupuesto agotado o número de teléfono no habilitado | Bloquear efecto, conservar borrador y permitir actuación manual autorizada |
| E19 | Evidencia corregida después de un reporte firmado | Preservar exportación original, emitir revisión con diff |
| E20 | Worker con lease vencido intenta confirmar después de su sustituto | Rechazo del commit obsoleto y un único resultado publicado |

**Diseño del dataset.** Empezar con al menos 20 casos financieros sintéticos repartidos entre limpios y erróneos, 3 formatos, documentos nativos y escaneados, distintos contratos y una muestra fotografiada con permiso. Preparar al menos 30 fotos de prueba con variedad de luz, orientación, corriente y oclusión; doble anotación en una fracción para medir desacuerdo. Reservar un juego ciego. Estos tamaños iniciales sirven para encontrar defectos y no justifican cifras poblacionales. Medir por factura, línea, material, periodo y sitio con numerador/denominador. Marcar incertidumbre donde el conjunto sea pequeño.

**Métricas del piloto.** Precisión de hallazgos = válidos revisados / hallazgos revisados. Recall = errores del auditor patrón detectados / errores patrón. Cobertura de automatización = líneas resueltas sin corrección / líneas elegibles. Reportar además documentos enviados a humano, minutos de revisión, diferencias por campo en OCR, calidad de visión por clase, tasa de abstención, tiempo de ciclo y recuperación conciliada. Muestrear también facturas sin hallazgos para estimar falsos negativos. Mostrar p50/p95 junto al tamaño de muestra y separar OCR, modelo y cola. Objetivos de arranque: 100% en fixtures de cálculo, 0 fugas, 0 envíos sin aprobación, 0 duplicados en ensayos de fallos y 100% de hallazgos aprobables con cita y fórmula. Un piloto pequeño usa revisión humana íntegra antes de reducir controles.

## 15. Costos, viabilidad y diferenciación

**Modelo de costo.** Coste por expediente = inferencia externa + OCR variable + consulta pública prorrateada + minutos de telefonía/canal + tiempo humano + parte asignada de energía, hardware y respaldo. Para inferencia local medir Wh con medidor disponible o reportar estimación explícita y ocupación del Mac. Guardar versión/fecha de precios y tokens de entrada, caché y salida; “desconocido” no equivale a cero. Usar doble métrica: coste técnico por factura y coste integral por expediente cerrado. Registrar auditorías que no generan ahorro.

**Referencias del Word para contrastar.** USD 0.0088/factura, USD 0.0038/foto, USD 1.83/llamada de 45 min y USD 0.86/sitio-mes son escenarios de inferencia y servicios del estudio. El Mac local y la revisión humana cambian la estructura de costos. Para 1.5 facturas y 12 fotos por sitio/mes, 0.20 llamadas mensuales, sumar frecuencia × costo medido, parte de monitorización, reporte, reintentos y soporte. Calcular margen con escenarios de 10, 50 y 100 sitios, ingresos efectivamente facturables y coste de operación por volumen. Sensibilizar tiempo del revisor, aceptación de créditos, volumen de fotos y concurrencia. Si la revisión consume cinco minutos a USD 45/h, ya añade USD 3.75 por expediente.

**Ahorro y monetización.** Mostrar cuatro columnas separadas: detectado, aprobado, recibido y futuro modelado. Facturación de éxito solo sobre crédito neto conciliado y atribuible. Comparar modalidad marca blanca de SmartWaste, híbrida de referencia USD 19/sitio/mes más 20% documentado, y SaaS USD 49/sitio/mes del Word. Son precios de prueba. En el piloto medir cuánto cuesta atender la cuenta y cuánto valor reconoce el CFO antes de publicar precio o promesa de margen.

**Activos que se acumulan.** Datos: grafo de reglas, evidencias y resoluciones con permisos de uso. Experiencia: captura en segundos y aprobación comprensible por un CFO. Ingeniería agéntica: suite de regresión y replay propios. Marca: independencia frente a transportistas y resultados conciliables. Lógica de servidor: reglas versionadas, precedencia, asignaciones y comparador documentado. No reutilizar documentos de un cliente para entrenamiento de otro sin autorización específica.

## 16. Plan de trabajo ejecutable en el Mac mini

Estimación orientativa para un desarrollador técnico con apoyo de asistentes: 12–20 jornadas efectivas para una primera instalación integral ensayada, más tiempos de revisión del cliente y altas de canales. La disponibilidad de hardware/modelos, acceso a muestras y calidad de los PDF pueden cambiar la duración. La ruta crítica es datos y permisos → reglas verificadas → evidencia y seguimientos → piloto. Las pantallas pueden iniciarse con fixtures mientras maduran los adaptadores.

| Paquete | Dependencia | Trabajo y responsable funcional | Puerta de salida |
|---|---|---|---|
| L0 · Banco local | Ninguna | Plataforma: perfilar Mac, instalar stack ARM64, DNS/HTTPS, volúmenes y semillas | Mac y iPad llegan al portal; reinicio y doctor verificables |
| L1 · Contratos y RLS | L0 | Backend: migraciones, sesiones, dos tenants, catálogo de servicios y archivos privados | E10 en lectura, escritura y descarga; duplicados aislados por cuenta |
| L2 · Corte financiero | L1 | Finanzas: fixture USD 700, parser simple, motor puro y cockpit | Caso de USD 100 reproducido antes de instalar cualquier LLM |
| L3 · PDF y tarifas | L2 | Ingestión: OCR multiformato, cotas de memoria, snapshots, MCP y revisión de cambios | Mismo resultado al procesar PDF nativo, escaneado confirmado y replay |
| L4 · Evidencia de campo | L1–L2 | Campo: cámara, QR, sincronización, visión, confirmación y enlaces | Usuario local completa 3-way match y puede rechazar enlace ambiguo |
| L5 · Reglas RSCO y ledger | L4 | ZWF/datos: aplicabilidad, turnos, materiales, tickets, destinos y coaching | E05 y E14, RSCOP de prueba y reporte con huecos |
| L6 · Disputas y seguimiento | L2–L4 | Finanzas/backend: firma de aprobación, outbox, correo de ensayo, plazos y abonos | E08, E09 y E15; último saldo concilia con documento |
| L7 · Agentes y fábrica | L2–L6 | Ingeniería: herramientas por rol, plantillas, watch panel, arena y router | Repetir un caso, observar bloqueo y revertir plantilla sin cambiar cálculo |
| L8 · Reportes y operación | L5–L7 | Plataforma/QA: exportaciones, backup, restauración, métricas, alertas y evaluación ciega | E01–E20 documentados, fallos abiertos por severidad |
| L9 · Canales conectados y piloto | L8 | Responsable del piloto: consentimientos, credenciales, directorio, cotejo con auditor | Pruebas controladas de canales disponibles y resultados firmados por sitio |
| B1 · Base44 opcional | Aceptación local y reglas de evento | Mapear servicios, probar límites y reconstruir el corte permitido | Misma entrada y salida financiera que local; evidencia de diferencias de plataforma |

**Primer bloque de construcción.** (1) Crear monorepo, composición local y prueba de salud. (2) Sembrar SoMa Food Court y BayView Tech Campus como cuentas sintéticas aisladas. (3) Escribir primero los oráculos de USD 100 y USD 40, pruebas 4/100 pies y chequeo de acceso cruzado. (4) Implementar el módulo puro, exponer POST audits y mostrar el cálculo en cockpit. (5) Añadir PDF y fotos reales de ensayo. El orden permite distinguir rápidamente un fallo de reglas de un fallo de OCR o un problema del modelo.

## 17. Despliegue, respaldo y respuesta a incidencias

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

## 18. Piloto con SmartWaste y expansión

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

## 19. Adaptación a Base44 después de validar la edición local

| Local completo | Candidato de evento | Prueba de paridad |
|---|---|---|
| React y API Node | Portal Base44 con cuatro vistas; funciones backend Deno | Cargar mismo fixture y ver los mismos importes y estados |
| Ocho raíces de dominio en PostgreSQL | Ocho entidades Base44 más datos mínimos para demo | Dos usuarios de organizaciones distintas prueban RLS/FLS incluyendo archivos |
| Núcleo TypeScript puro | Módulo compartido de reglas; verificar ruta de empaquetado disponible | Ejecutar suite dorada en ambos runtimes |
| Scheduler y cola durable | Jobs cortos con estado persistido y automatización | Reanudar tras timeout sin duplicar |
| Adaptadores MCP, chat, correo y voz | Apify MCP y Superagent; unión por Press 1 al número verificado del equipo | Mostrar acuse o marcar simulación; el mismo digest exige aprobación |
| TraceLog y exportaciones locales | Consola mínima de trazas y descarga de expediente sintético | Navegar del hallazgo al cálculo y evidencia |

La documentación de Base44 indica 5 minutos de ejecución, 128 MB de memoria y hasta 10,000 solicitudes salientes por llamada; dividir OCR y tareas largas, verificar límites de la cuenta el día de la prueba. El rol de servicio puede omitir RLS y FLS; cada función privilegiada debe validar identidad y alcance. Conservar secretos en backend. El producto documenta la unión del humano verificado a una llamada con la tecla 1. [Funciones](https://docs.base44.com/developers/backend/resources/backend-functions/overview) · [Seguridad](https://docs.base44.com/developers/backend/resources/entities/security) · [Superagent](https://docs.base44.com/changelog/product)

**Ventana de evento, hora de San Francisco.** La convocatoria indica kickoff 11:00, Q&A 11:30, construcción 12:00–17:00 y demos 17:30 el sábado 5 de diciembre. En el kickoff confirmar reto presentado y qué código/datos permiten reutilizar. Si requieren construcción nueva, usar el sistema local como referencia interna para reimplementar el corte permitido. Hora 1: esquema, permisos y regla financiera. Hora 2: PDF, snapshot Apify y auditoría desplegada. Hora 3: foto confirmada y ledger. Hora 4: guardián, aprobación y canal de prueba. Hora 5: aislamiento, escaneo, video de respaldo y entrega objetivo 16:50. Si un conector falla, mostrar fuente o captura de prueba con estado claramente identificado. [Convocatoria ITCHATHON](https://luma.com/p2cjmz2s)

**Demo de tres minutos.** 0:00–0:35, mostrar la línea dudosa de una factura y la falta de evidencia del retiro. 0:35–1:35, revisar la fuente y el cálculo reproducido. 1:35–2:20, capturar foto, confirmar corriente y mostrar qué parte sigue sin probarse; aprobar un expediente realmente sustentado y observar el trace. 2:20–3:00, ofrecer piloto con un sitio, número de documentos, métrica, responsable y fecha. Distinguir cálculo sintético, prueba de canal y crédito real si ya existe.

## 20. Acta de aceptación del proyecto

El responsable técnico entrega URL LAN, identificación del build, manifiesto de versiones, instrucciones de arranque y resultados E01–E20. El revisor financiero firma el cálculo al centavo, las cuatro columnas de ahorro y la conciliación parcial. El encargado de campo completa captura, revisión y corrección desde el iPad. El responsable Zero Waste verifica unidades, destinos, cobertura y exportación. El operador restaura una copia en una base vacía y repite un caso con la red desconectada. Documentar cambios de alcance, módulos simulados, métricas pendientes y nombre del responsable de cerrar cada excepción.

El Mac mini queda listo para el piloto cuando el equipo puede reproducir una factura, explicar por qué otra quedó bloqueada, atribuir un crédito al comprobante correcto y recuperar el conjunto después de un fallo. La decisión posterior sobre Base44 se toma con esos resultados a la vista.
