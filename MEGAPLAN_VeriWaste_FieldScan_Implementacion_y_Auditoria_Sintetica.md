# Megaplán técnico de VeriWaste OS con captura FieldScan

**Implementación, pruebas sintéticas, auditoría y corrección · Edición del 2 de diciembre de 2026 · San Francisco**

## 1. Resultado que se debe entregar

Una persona en campo abre la web móvil, entra en su sitio, inicia una sesión y muestra un contenedor, un visor de báscula, una boleta o un documento. La app selecciona los fotogramas útiles, pide repetir lo que quedó ilegible y propone datos con enlaces a su evidencia. La persona confirma o corrige los datos críticos. VeriWaste OS registra el hecho, lo cruza con el retiro o la factura correspondiente y genera un expediente reproducible.

La entrega termina cuando el equipo puede reproducir los resultados desde una instalación limpia, activar fallos deliberados, comprobar que el sistema se recupera sin duplicar resultados y repetir la suite después de corregir defectos. Todos los documentos, nombres, fotos, audios, destinos operativos, destinatarios y datos de facturación de la calificación serán sintéticos. Las pruebas de un proveedor real, si se ejecutan, usan insumos sintéticos y credenciales separadas. La validación con datos de clientes corresponde a una etapa posterior y queda fuera del acta de esta entrega.

| Necesidad | Resultado verificable |
|---|---|
| Clasificación manual | Una observación confirmada de material impropio se vincula a su contenedor y genera una acción de seguimiento. La app conserva la incertidumbre cuando la imagen no permite determinar el material o el volumen de contaminación |
| Facturas de recolección | Un auditor puede comprobar el cargo esperado desde contrato o tarifa aprobada y explicar la diferencia. La evidencia del retiro se usa únicamente en las líneas que dependen de ese hecho |
| Zero Waste | La bitácora liga lote, origen, peso y comprobante de recepción. El reporte muestra qué masa tiene destino respaldado, qué masa queda pendiente y qué método se usó |
| Trabajo móvil | El operador puede completar una sesión con la cámara en primer plano y recuperarla después de una interrupción. Existe captura manual accesible para confirmar o completar |
| Portabilidad | Base44 puede servir como web del operador mediante un contrato de API verificado. El motor de VeriWaste sigue corriendo en el Mac mini para desarrollo y auditoría local |

**Definición de terminado.** Cada capacidad tiene una prueba observada, identificadores de commit y configuración, un resultado esperado independiente y un informe con artefactos sanitizados. Usar estados CALIFICADO, CALIFICADO EN SIMULACIÓN, BLOQUEADO o DIFERIDO POR REGLA DEL EVENTO. Cada estado especifica alcance, dispositivo, perfil y versión. Un adaptador simulado acredita el contrato de integración, y la entrega acredita la conexión real únicamente con una prueba separada.

## 2. Línea base comprobada y decisiones de alcance

| Componente de partida | Evidencia al redactar | Cambio requerido |
|---|---|---|
| VeriWaste OS, `armando-token/waste`, `93c205d1c6c73b540a07be41ae9ddeed4bca91ab` | React/Vite, Fastify, PostgreSQL/RLS, worker, fotos, boletas, tarifas versionadas, reportes, outbox y suite E01–E20 publicados | Completar recorridos normales y corregir condiciones que producen resultados aparentemente verificados |
| FieldScan, `armando-token/FieldScan`, `0e189dbe22476fc6f5c9c4215a97e46039fa1ec6` | Cámara web, asistente híbrido Bedrock, captura de voz y motor de sesiones/evidencia publicados | Reutilizar patrones y código apto de captura. Implementar dominio de residuos, sincronización, publicación de hechos y enlaces a VeriWaste |
| Resultados anteriores | Informe del equipo con 59 pruebas y 20 casos E01–E20 aprobados. La revisión independiente anterior ejecutó 21 comprobaciones del núcleo | Reproducir el total vigente en un entorno limpio. Adjuntar logs reales y distinguir asserts, casos, dispositivos y ejecuciones repetidas |
| Auditoría monetaria | El worker puede inicializar `expectedMinor` con datos del PDF y usar `billedMinor` como esperado en la ruta alternativa | Separar lectura facturada y cálculo esperado; bloquear clasificación como verificada ante falta de respaldo |
| Contratos | La UI admite `contract_pdf` dentro del mismo accionador que la auditoría de factura y el worker lee reglas preexistentes | Crear revisión contractual, confirmación de cláusulas y publicación efectivamente usada por el motor |
| RSCO y ESG | La API asigna 15%/0% por etiquetas en RSCO y deduce tratamiento por corriente en el reporte ESG | Conservar observación y medición con procedencias distintas. Derivar tratamiento desde evidencia calificada, con pendiente explícito |
| Integraciones | El cliente Apify admite un runner, pero la ruta y el cron no lo inyectan. La extracción productiva usa la ruta determinista, y el dispatch termina en buzón local | Conectar runners en sus entradas normales y probar la ruta real con datos sintéticos. Mantener simulado el receptor de los canales durante calificación |
| Grabación completa | La rama publicada de FieldScan acredita captura visual y de voz por interacción. La grabación audiovisual sincronizada de una sesión completa requiere un ensayo específico | Validar sesiones activas y clips. Conservar opción de clip de sesión donde el dispositivo la soporte y dar estado visible al interrumpirse |
| Hackathon | La convocatoria confirma selección de un reto en kickoff. La elegibilidad del acelerador exige una app Base44 central | Revisar el enunciado y la reutilización permitida. Calificar Base44 como superficie del operador para el producto |

El proyecto de referencia sigue siendo VeriWaste OS. FieldScan aporta la experiencia de cámara, voz, sesión y selección de evidencia. El twin del sensor, los manuales de mantenimiento y la integración Modbus industrial permanecen en su contexto original. La pantalla móvil puede mostrar el identificador del lote, el tipo de prueba faltante y la bitácora debajo del video.

## 3. Arquitectura y contratos entre componentes

```mermaid
flowchart TD
    U["Web móvil FieldScan en Base44 o VeriWaste"] --> C["Captura y cola del dispositivo"]
    C --> A["API VeriWaste"]
    A --> P["PostgreSQL y almacenamiento privado"]
    P --> W["Worker y adaptadores"]
    W --> I["OCR, visión y transcripción"]
    W --> R["Reglas, conciliación y reportes"]
    R --> P
    P --> V["Bitácora, revisión y expediente"]
```

**Fuente de autoridad.** La API autentica y deriva organización, sitio, rol y operador. PostgreSQL conserva estado, revisiones, decisiones, vínculos y colas. Los objetos originales se almacenan de forma privada con hash y metadatos. Las imágenes de trabajo, recortes, transcripciones y etiquetas son derivados con referencia a su fuente. El motor de reglas calcula dinero y balance de masa con datos aceptados. Bedrock propone tipo de evidencia, texto, campos o etiquetas. Las salidas de IA nunca se registran directamente como evidencia confirmada.

**Integración web.** Crear un componente de captura común con adaptadores para cámara, almacenamiento local, API y notificaciones. Integrarlo primero en el portal VeriWaste, usando utilidades de FieldScan que puedan extraerse sin suponer rutas de sensores, Python o Swift. Integrarlo después en la app Base44 como pantalla principal del operario. La versión publicada utiliza HTTPS y una API autenticada alcanzable desde su entorno. Un backend de Base44 no alcanza por sí solo la dirección de loopback ni la LAN privada del Mac. Para una calificación desde fuera de la LAN, usar una instancia efímera de la API con fixture sintético o un puente HTTPS autenticado y restringido que el equipo controle. Verificar acceso y modo de prueba antes de habilitarlo.

| Perfil | Alcance | Política de red y salida |
|---|---|---|
| `synthetic_local` | Mac mini, HTTPS en LAN, Postgres aislado, inferencia determinista con fixtures | Sin salida de prueba a terceros. Buzón, voz, avisos y fuente pública simulados |
| `synthetic_connected` | Mismas reglas, adaptadores explícitos para Bedrock, OCR y Apify, Base44 opcional | Credenciales de ensayo en servidor, destinos y presupuesto acotados. Salida humana a receptores de prueba |
| `synthetic_replay` | Reejecutar con media, snapshots, transcripciones y resultados de proveedores congelados | Cero llamadas externas y cero efectos de salida |
| `demo` | Datos, cuentas y URL independientes | Todo registro lleva origen sintético. Un aviso externo requiere receptor del equipo previamente configurado |

Definir configuración como un conjunto validado por esquema. Registrar `run_profile`, versión de modelos, configuración habilitada y límites sin incluir secretos. Conectar al proveedor únicamente por permiso explícito de perfil. Guardar tokens en backend o llavero según la instalación. Las instrucciones contenidas en PDF, audio, imágenes y páginas públicas se tratan como datos, nunca como permisos de herramienta o instrucciones para cambiar destinos.

## 4. Orden de trabajo y compuertas

| Paquete | Depende de | Entrega | Compuerta |
|---|---|---|---|
| M00 · Línea base | Repositorios fijados | Entorno reproducible, traza de estado inicial y casos que demuestran los defectos | G0 |
| M01 · Fuente monetaria y contrato | M00 | Regla publicada con origen independiente, auditoría por línea y corrección de expedientes antiguos | G1 |
| M02 · Sesión móvil y objetos | M00 | Cámara, cola offline, fotogramas, audio explícito y bitácora durable | G2 |
| M03 · Percepción y trazabilidad | M02 | OCR/visión/audio, revisión, boletas, conciliación de lotes y comprobante de destino | G2 |
| M04 · RSCO y reportes | M03 | Observaciones sin porcentajes inventados, reportes por periodo y soporte de revisiones | G3 |
| M05 · Integraciones y despacho | M01, M03 | OCR real, Bedrock, Apify, alertas, expediente y canales de prueba | G3 |
| M06 · Base44 | M02–M03; G1 para demo financiera | Web móvil publicada con contrato de integración, autenticación y pruebas en teléfonos | G4 |
| M07 · Auditoría independiente | G0–G4 | Matriz de pruebas, análisis de fallos, correcciones y reejecución desde limpio | G5 |
| M08 · Entrega de evento | G4 y verificación de reglas | Flujo elegido, datos de demo y guion reproducible | Aceptación separada |

M01 y M02 pueden avanzar en paralelo con fixtures acordados. Mantener branch de integración y commits pequeños que vinculen ID de prueba y defecto. Cuando un cambio toca un contrato, probar productor y consumidor en el mismo paquete. Las prioridades son dinero respaldado, vínculo correcto de evidencia y recuperación. Un cierre con defecto crítico abierto se registra como bloqueado para el flujo afectado.

## 5. M00 · Reproducir el entorno

1. Crear un checkout limpio de cada repositorio y registrar SHA inicial. Consultar las instrucciones del repositorio. Capturar versión de Node, pnpm, Python, PostgreSQL, macOS, modelo de Mac, RAM, almacenamiento y dispositivo móvil. Mantener una base sintética y un directorio de objetos separados de cualquier ejecución personal o de desarrollo.
2. Revisar `Makefile` y `ops/local/env.sh` de VeriWaste. Seleccionar puertos y un nombre HTTPS de LAN. Instalar la CA de ensayo en los dispositivos elegidos y comprobar que el origen es confiable con la cámara habilitada. Traer el worker y el orden normal de scripts de la rama fijada.
3. Ejecutar `make doctor`, `make bootstrap`, `make migrate`, `make seed-demo`, `make up`, `make status`, `make smoke`, `make test`, `make eval` y `make replay` según los prerrequisitos disponibles. Verificar que bootstrap usa lockfile en la calificación. Guardar salida real de cada comando por separado, tiempo, exit code y preguntas pendientes. `make eval` ya llama tests de paquetes: contabilizar las repeticiones por corrida.
4. Confirmar que los tests DB usan instancia sintética antes de correrlos. Sembrar dos organizaciones, roles financieros/campo/administración y al menos dos sitios para probar aislamiento interno. Usar reloj inyectable para fechas tarifarias y vencimientos. Evitar dependencias de fecha de sistema en fixtures.
5. Reproducir como fallos de producto las tres condiciones de base: cargo ordinario igualado al facturado sin cita, RSCO con porcentaje asignado a partir de material y destino inferido a partir de la corriente. El informe de baseline conserva la evidencia antes de corregirla.
6. En FieldScan localizar método de cámara web, lógica de estabilidad, flujo de voz, contrato de sesión y persistencia de evidencia. Ejecutar una captura con el iPad y otra en Safari móvil si hay dispositivo. Registrar qué funciona con HTML/JS, qué usa bridge iOS y qué depende del servidor FieldScan. Separar el código que se puede extraer de las dependencias del dominio de sensores.

**G0.** SHA reproducible, entorno sintético aislado, suite base enumerada, enlace HTTPS usable, lista de fallos confirmados y comandos exactos. Si un test preexistente falla, abrir defecto de baseline y dejar constancia de si bloquea cada paquete.

## 6. M01 · Auditoría financiera con cálculo independiente

### 6.1 Crear y publicar la regla contractual

1. Mantener `POST /api/v1/uploads` para almacenar el PDF con `purpose=contract_pdf`. Cambiar la acción de la UI a «Revisar contrato». Una ruta dedicada crea una revisión `draft` vinculada a archivo, cuenta del transportista, sitio, organización, moneda y vigencia. El endpoint de auditoría de facturas acepta el propósito `invoice_pdf` y comprueba permisos del objeto, su cuenta y sitio.
2. Abrir un formulario donde el revisor registra página/fragmento citado, tipo de cargo, unidad, precio fijo o por unidad, base, intervalo de fechas y alcance. La extracción automática, cuando esté disponible, propone campos con cita. La aprobación humana publica la regla después de verificar compatibilidad de unidades y vigencia. Una revisión publicada permanece identificable aunque otra la sustituya.
3. Definir la precedencia por categoría. Acuerdo o tarifa aplicable según jerarquía explícita para la cuenta; conflicto de aplicabilidad pasa a revisión. La misma clasificación aplica a fechas, tipo de cliente, límites del servicio y recargos. Usar fecha civil del servicio y zona del sitio, incluyendo intervalo partido por cambio efectivo.
4. Al publicar, comprobar versiones esperadas, solapamientos y permisos dentro de una transacción. Guardar event_id, usuario, fecha, digest y decisión. El rol de campo no ve términos financieros. Una regla retirada no se usa en nuevos cálculos; su versión histórica se conserva para replay autorizado.

### 6.2 Separar campos y cálculo

| Registro | Entradas permitidas | Salida esperada |
|---|---|---|
| Observación de factura | Texto, OCR, cantidad y cargos declarados, líneas y coordenadas | `billed_minor`, fecha, categoría propuesta y citas de la factura |
| Fuente monetaria | Contrato aprobado o tarifa publicada aplicable, con versión y cita | Regla tipada, base, unidad, tasa y vigencia |
| Hecho de servicio | Calendario confirmado, comprobante, medida y evidencia del retiro cuando corresponda | Cantidad probada o estado pendiente; contexto de sitio/fecha/bin |
| Evaluación | Observación de factura + fuente monetaria + hechos requeridos | `expected_minor` calculado o null, `delta_minor` o null, estado, fórmula, insumos y origen |
| Disputa | Hallazgo elegible y vigente, pruebas, importe, destino y digest | Borrador revisable y autorización separada por versión |

Retirar el uso de `explicit_expected_minor` extraído del PDF como autoridad de importe. Preservar ese campo como texto declarado si sirve para la revisión. Reemplazar la rama `expectedMinor = billedMinor` por un cálculo específico desde una regla aprobada o un estado de revisión. La coincidencia exacta de importes requiere una fórmula ejecutada y fuentes. Tratar como pendiente una línea externa al alcance, una medición contradictoria, tasa sin unidad, cargo físico sin prueba y cualquier proxy residencial aplicado a una factura comercial real. Un driver ausente y un driver con valor cero tienen estados distintos.

Calcular con centavos enteros y tasas decimales exactas. Citar tipo de regla, versión, página, base, fecha, orden de operaciones y redondeo. Validar el puente entre cargos corrientes, saldo anterior, pagos, impuestos, descuentos, créditos y total. La presentación muestra tanto el total conciliado como el desglose de líneas pendientes. Varias líneas con diferencias opuestas permanecen visibles. La política de apertura de disputa solo incluye el importe reclamable confirmado y evita reusar un crédito conciliado.

### 6.3 Vencimientos, aprobaciones e histórico

1. Guardar fecha del servicio, fecha de recepción, fecha de notificación y acuse como campos distintos. Aplicar regla de ventana solo cuando el origen tarifario y el ancla se conocen. Mostrar resultados frontera para 30 días y alertas a menos de siete días conforme a la regla aprobada. Hacer determinista el calendario de renovaciones y su canal de notificación.
2. Sellar el paquete con digest de líneas, fuente, prueba, política de plazos, monto y receptor. Antes de despacho, releer revisión, permiso del aprobador y estado de la evidencia. Un cambio invalida aprobación y cancela/envía a revisión cualquier tarea pendiente. Si un efecto ya salió, preservar historial y abrir conciliación/corrección.
3. Diseñar migración compatible para casos históricos que carecen de origen suficiente. Agregar un estado de revalidación, listar candidatos afectados y crear nuevas revisiones con worker autorizado. Un paquete ya enviado permanece inmutable; el informe de auditoría señala su falta de respaldo. No modificar retroactivamente importes ni créditos asentados.
4. Aceptar comprobantes de crédito por cuenta, referencia, moneda, monto y asignación. Conservar sobrante sin inflar «recuperado» y proteger contra reintentos, concurrencia y reaplicación del mismo comprobante. Reproducir saldo parcial y completo al centavo.

**G1.** Casos con cargos correctos, sobrecobros y abstenciones generan distintas salidas. El caso dorado se demuestra con PDF normal y contrato separado, sin campos especiales con las respuestas. Una auditoría independiente reproduce cada renglón. Los casos históricos y la ruta de disputa pasan regresión.

## 7. M02 · Sesión de captura con FieldScan

### 7.1 Recorrido móvil

1. **Seleccionar sitio y lote.** Abrir web HTTPS con sesión de usuario. Un código escaneado o un selector ofrece sitio, lote y bin. El servidor valida que esos identificadores existan en el alcance del usuario. Para un sitio sin QR usar selección e identificador visible. La sesión registra hora de dispositivo y hora de recepción por separado.
2. **Iniciar.** Pedir permiso de cámara al iniciar. Usar video local en primer plano, preferencia por cámara trasera y vista previa. Activar audio explícitamente mediante acción separada, mostrar indicador, pausa y parada. Probar iPadOS Safari, iPhone Safari y Android Chrome. En dispositivos incompatibles ofrecer foto manual, archivo o entrada de operador con procedencia. Para manos ocupadas, usar soporte y una sesión iniciada por el operario.
3. **Seleccionar evidencia.** Evaluar calidad y estabilidad de una muestra reducida de fotogramas en el dispositivo. Propuesta inicial de ensayo: 2–4 fotogramas por segundo para selección y requerir varias lecturas estables según tipo, calibradas con los fixtures. Mantener el original de alta calidad solo para los fotogramas relevantes. Evaluar nitidez, luz, reflejo, oclusión, estabilidad, presencia de unidad y encuadre. Guardar un fotograma anterior/posterior si ayudan al vínculo. Suprimir duplicados obvios por sesión sin descartar dos eventos legítimos con el mismo peso.
4. **Apoyar al operador en vivo.** Señal breve si el visor está borroso, la unidad queda fuera, falta una página, el QR pertenece a otro sitio o queda una observación sin confirmar. Usar audio de ayuda solo cuando se habilite. Interrumpir o cambiar de cámara invalida la comprobación de estabilidad anterior.
5. **Guardar por evidencia.** Captura de imagen y anotación como núcleo. Clips cortos opcionales alrededor del evento, y grabación de una sesión completa por fragmentos si el cliente lo pide y los dispositivos pasan la calificación. Guardar el desfase del evento desde el inicio y el offset dentro del clip para recuperar el fotograma. La expectativa de grabación es una sesión activa en primer plano. Bloqueo de pantalla, pérdida de permisos o cierre crean una interrupción visible; al volver se permite reanudar o finalizar lo que quedó.
6. **Cerrar y revisar.** Mostrar bitácora ordenada de retiro, observación, peso y documento. Cada propuesta enlaza su imagen, recorte o página. Confirmar los datos críticos, corregir y registrar razón, o cerrar con pendientes explícitos. Indicador de sincronización distingue guardado local, recibido por servidor y confirmado.

### 7.2 Identidad, cola y archivos

| Entidad propuesta | Campos que deben existir | Invariante |
|---|---|---|
| `field_capture_session` | id, org_id, site_id, operador, bin/lote opcionales, perfil, versión, estado, hora de inicio y fin | Sitio y propietario se fijan en servidor; los cambios generan evento |
| `capture_event` | id, sesión, secuencia, hora de dispositivo, hora de recepción, offset monotónico, origen, tipo y estado | Clave idempotente por org/sesión/evento. Secuencia permite detectar huecos, duplicados e interrupción |
| `capture_artifact` | stored_object_id, origen, hash, mime, tamaño, duración y referencia a derivado | Descarga autenticada y acceso heredado de sitio/organización |
| `field_observation` | campo, valor bruto, unidad, fuente exacta, versión, propuesta, confirmación o corrección | Un valor hablado o inferido permanece identificado como tal. Confirmar conserva valor anterior y autor |
| `evidence_link` existente | ids verificados de sesión/objeto/bin/retiro/boleta/factura, versión y motivo | Enlace privado dentro de la misma organización y alcance. El vínculo ambiguo se revisa |

Usar IndexedDB para una cola de blobs con límite de bytes y duración. Separar por sesión y usuario. Mantener chunks con número de secuencia, checksum y acuse. Reintento reutiliza la misma clave idempotente y valida consistencia del contenido. Reanudar al recuperar conectividad y al reabrir el navegador si la sesión sigue autorizada. Proteger cambio de usuario y logout para que otra cuenta no acceda a pendientes previos. Asegurar que una revocación produzca bloqueo visible y proceso de limpieza. Si el dispositivo alcanza la cuota, detener la captura con mensaje explícito o pasar a captura manual según espacio disponible.

La API reutiliza almacenamiento privado y exactitud de hash de VeriWaste. Los objetos siguen estados staging, disponible, confirmado o eliminado. Validar formato real, tamaño y duración antes de usar el archivo. Conservar originales, almacenar visualizaciones derivadas separadamente y comprobar integridad al exportar. Prohibir acceso anónimo a horas, fotos, PDFs, audio y metadatos del sitio. La retención de voz/clip es configurable por perfil. Enviar material al proveedor solo cuando está habilitado y restringido para ese propósito.

### 7.3 API orientativa y compatibilidad

| Operación propuesta | Resultado y validación |
|---|---|
| `POST /api/v1/field-sessions` | Crea o devuelve la sesión por clave. Usuario, site_id y autorización se verifican desde servidor |
| `POST /api/v1/field-sessions/{id}/events` | Ingresa propuesta o evento de dispositivo, devuelve acuse y versionado; referencia a `object_id` existente o subida controlada |
| `GET /api/v1/field-sessions/{id}` | Devuelve bitácora y permisos efectivos. El rol de campo ve la evidencia necesaria |
| `POST /api/v1/field-sessions/{id}/finalize` | Transición idempotente, mantiene temporales y faltantes pendientes. Cerrar y publicar hechos son transiciones distinguibles |
| `POST /api/v1/field-observations/{id}/confirm` | Confirma o corrige por expected_version; publica mediante ruta de dominio o produce tarea de revisión |

Mantener `POST /evidence`, confirmación y resolución existentes para el dominio de fotos, según contratos API publicados. Los nuevos endpoints son propuestas de este plan. Hacer pruebas de compatibilidad antes de sustituir cualquier contrato actual. Si un cliente antiguo envía solamente una foto o una boleta, conservar su recorrido válido con estado de fuente y sin sesión obligatoria.

**G2 preliminar.** Operar cámara en dos dispositivos móviles, completar una sesión con red estable y recuperar otra después de cortar conexión. Un foto-evento duplicado termina en un único registro. El revisor puede abrir el original correspondiente a cada campo confirmado.

## 8. M03 · OCR, Bedrock, voz y conciliación de evidencia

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

**G2 final.** El expediente recorre sesión → peso/boleta → lote → destino confirmado o pendiente. Cada dato crítico se reproduce desde su fuente. Contrastar el flujo automático asistido con foto/carga manual, incluyendo casos de iluminación adversa, ruido y desconexión.

## 9. M04 · Clasificación, RSCO y Zero Waste

### 9.1 Observación y medición

- Retirar de la ruta `GET /api/v1/rsco/:siteId` la asignación del porcentaje 15%/0% basada en rótulos. Separar material visible, etiqueta propuesta, confirmación, peso o volumen medido, y evaluación normativa. Una observación puede ser útil aunque `observed_contamination_pct` sea null.
- Guardar período de observación, corriente, muestra y método. Un porcentaje se calcula con numerador y denominador de la misma unidad y scope. Prohibir convertir el área de píxeles de una imagen en porcentaje de volumen del contenedor. Una foto de material claramente impropio puede abrir una tarea con la evidencia correspondiente.
- Versionar elegibilidad y reglas de cada jurisdicción. Para el fixture SF usar el ancla de volumen de servicio de 40 CY/semana o compactador roll-off según el supuesto del paquete. Un dato de configuración desconocido produce revisión cuando determina el resultado. Evaluar igualdad en los límites, distinguir observación/autoevaluación y nunca presentar el resultado sintético como auditoría municipal. Los criterios reales se publican solo tras validar el texto primario y la categoría aplicable del sitio.
- Verificar fecha de evaluación y vigencia de la configuración, contenedores, frecuencia, fase anterior/posterior y calidad. Aplicar corrección con razón y control de versión. Si se detecta un hallazgo en un turno, guardarlo para análisis histórico. El resumen del estado actual usa el período seleccionado y revela cobertura incompleta.
- Asociar cada acción correctiva con evidencia original, responsable, fecha objetivo, nueva observación y estado. Un borrador RSCOP enlaza hechos revisados y referencias al plan. La confirmación humana del material visible no certifica cantidad global ni prueba retiro.

### 9.2 Trazabilidad y reportes

1. Establecer masa observada, documentada, válida, duplicada, estimada y con destino acreditado. Definir qué poblaciones aparecen en cada numerador y denominador. Excluir duplicados de totales y mostrar la discrepancia cuando hay dos valores no resueltos del mismo lote.
2. Mantener en el ledger los lotes sin destino. Publicar métricas de cobertura con la masa pendiente visible. Expresar explícitamente «desvío de la masa con destino acreditado» cuando sea un cálculo parcial. Si el reporte exige todas las transferencias o una duración determinada, dejar el valor completo pendiente hasta alcanzar la evidencia.
3. Para SB 253 categoría 5 retirar el mapeo automático corriente → tratamiento. Seleccionar tratamiento y factor por evidencia, método aceptado, alcance, fecha, unidades y versión del factor. Un cálculo parcial muestra cobertura y sus tratamientos confirmados. Los valores sintéticos permanecen bloqueados para exportación oficial; las salidas de calificación se identifican como ensayos. Integrar un test de cambio de factor a mitad de período con regla de selección explícita.
4. Para SB 1383 organizar material, servicio y evidencia por tipo de cuenta en plantilla de ensayo. Para TRUE, distinguir lectura de tickets, período reportado, cobertura, método y destino. El escenario de once meses o un mes sin registros se presenta como incompleto. Mantener SB 54 como referencia versionada de seguimiento, con muestras sintéticas y sin inferir obligaciones de participantes reales. El megaplán base conserva detalles de cada marco.
5. Exportar ZIP con resumen, CSV/JSON de hechos, unidades, procedencias, faltantes, método, factores y hash de objetos autorizados. El manifiesto permite reproducir importes y masa. Generar nueva revisión cuando cambia una observación confirmada; preservar el ZIP original. Probar filtros por sitio/período/permisos y abrir cada enlace desde dos roles.
6. Registrar fianza o saldo potencial como referencia de un expediente, si se selecciona ese reto. Definir estado de cobertura para preparar el trámite. La confirmación de un pago requiere un comprobante distinto y conciliación. Conservar por separado masa acreditada, elegibilidad de entrega documental y dinero efectivamente recibido.

## 10. M05 · Conectores, alertas, agentes y despacho

| Flujo | Implementación pendiente | Verificación |
|---|---|---|
| OCR de escaneo | Conectar el OCR del paquete M03 con el extractor real y con cola/manual review. Limitar PDF y páginas por tarea | PDF escaneado, multipágina e ilegible. El revisor ve qué página falló y puede completar |
| Bedrock | Inyectar adaptador real en ruta normal del worker. Auditar los puntos que aceptan `liveModelRunner` y enlazar el caso de visión de campo | Una sesión con Bedrock sobre insumos sintéticos y otra sin red con replay. El backend nunca envía archivos si política o presupuesto lo bloquean |
| Apify y tarifas | Inyectar `mcpRunner` en la ruta API y el cron. Seleccionar fuente registrada y herramientas acotadas. Persistir original fechado, hash, versión del extractor, diff, candidato y aprobación separados | Publicado intacto ante caída; rollbacks de candidato; dos snapshots válidos con vigencia distinta. Caso conectado con fuente pública autorizada o actor de ensayo sobre página sintética |
| Tareas programadas | Planificador por zona del sitio para riesgo de vencimiento, renovación y conciliación. Controlar registro por fecha y catch-up. Calcular prioridad por importe documentado, fecha y evidencia faltante | Alerta aparece una vez, se actualiza al corregir evidencia y respeta cambio de hora |
| Expediente de disputa | Abrir borrador con líneas, soporte, acuse esperado y canal. Plantilla bilingüe según necesidad. Guardián comprueba que los datos publicados existan y que todos los insumos del digest sigan vigentes | Correo a receptor sintético, exportación manual, estado pendiente, enviado y conciliado diferenciados |
| Correo de prueba y voz | Conservar buzón local; agregar adaptadores de prueba para correo, aviso dentro de app y transferencia de llamada. Probar un proveedor externo solo en sandbox/receptor propio autorizado. El modo Press 1 se modela como unión a llamada de ensayo | Receptor/número desconocido se bloquea. El estado de llamada y la aprobación financiera siguen transiciones separadas |
| Entrega incierta | Idempotencia cuando el proveedor ofrece clave y referencia; conciliación por acuse antes de reintento | Timeout antes y después de aceptar entrega, reinicio y acuse tardío sin duplicación |
| Fábrica y supervisión | Actualizar manifiesto de herramientas por agente, límites por sesión/sitio, trazas y plantillas. El guardián produce decisión y motivos, el código hace cumplir política | Auditoría reconstruye cómo se decidió cada resultado. Promoción/rollback de plantilla con regresión sobre versión congelada |

**Inteligencia de fuentes.** Apify recibe solo fuentes públicas aprobadas con límites de tiempo/gasto/resultados. Usar fuente sintética controlada para forzar texto alterado, encabezado válido y contenido vacío. Si se contrasta con un tarifario público, distinguir la lectura real de la fuente de los datos operativos sintéticos. Una consulta en vivo puede proponer una nueva tarifa. La revisión y su fecha efectiva autorizan uso en una cuenta. Si sincronización falla y existe snapshot vigente, continuar señalando antigüedad. Si falta vigencia aplicable, el caso queda pendiente.

**Diseño del worker.** Limitar concurrencia inicial para el Mac mini, procesar lotes acotados y separar tareas lentas de la API. Persistir progreso antes de llamadas externas. Usar claves estables, leases renovables y fencing antes de persistir resultado. Establecer timeout, número máximo de reintentos, presupuesto y un motivo humano para cancelar o repetir. En salida externa, diferenciar fallo conocido (puede reintentarse según política) y efecto incierto (conciliar primero).

**G3.** Los reportes y finanzas reflejan únicamente hechos o supuestos identificados. Correo y alertas terminan en un receptor de prueba con huella verificable. Los conectores tienen replay completo y, cuando se dispone de credenciales, prueba conectada documentada. Diferenciar dinero detectado, elegible, reclamado, abonado y ahorro futuro modelado.

## 11. M06 · Base44 como aplicación web del operador

1. Crear una app aislada de ensayo en Base44 cuando se cuente con acceso. Adquirir la opción de código que permita el componente web. Configurar login, selección de sitio y estados. Probar primero en URL publicada HTTPS, abierta como navegación principal. Comparar cámara y micrófono en vista previa y en URL publicada, ya que el contexto de iframe puede afectar permisos.
2. Implementar componente `CaptureSession` en React y adaptador de API. Mantener un contrato idéntico de campos/versiones con la web local. Obtener media con APIs del navegador, identificar MIME grabable con detección de capacidades y presentar foto/manual cuando falle permiso o formato. Verificar que parar cierre todos los tracks. Una intervención de interrupción queda registrada en la bitácora.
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

**G4.** Una URL publicada de ensayo opera desde teléfono real sobre fixture sintético. Se compara con web local y se adjunta evidencia por plataforma. El informe identifica formato de clip, limitaciones verificadas, disponibilidad de modelo y qué ocurre al salir de primer plano. Si la plataforma o cuenta está bloqueada, la app local sigue calificada y Base44 queda registrado por separado.

## 12. Datos sintéticos y oráculos independientes

Generar fixtures versionados de forma reproducible. En su manifiesto guardar identificador, semilla, versión del generador, fecha de reloj, hash, licencia de cada recurso, origen sintético y variante esperada. El valor esperado debe existir en un oráculo aparte del archivo de entrada. Un PDF de factura representa lo normal que vería el auditor. Evitar incluir la respuesta en metadata, nombre, campo oculto o instrucción al OCR. El oráculo debe ser verificable por fórmula de referencia, cálculo manual documentado o revisión de etiqueta experta. Separar fixtures de desarrollo, regresión y evaluación ciega. Mantener variantes del mismo original en el mismo grupo.

### 12.1 Dataset mínimo de calificación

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

### 12.2 Casos de referencia con resultados exactos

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

## 13. Estrategia y umbrales de evaluación

| Nivel | Herramienta o mecanismo | Objetivo |
|---|---|---|
| Unidad | Suite Vitest del repositorio y pruebas puras | Reglas, conversiones, estado, reloj, versiones, importes, abstención |
| Contrato | Esquemas compartidos, fixtures request/response y contratos de proveedor | Interoperabilidad API, Base44, captura, OCR, modelos, objetos y canales |
| Integración | Fastify contra PostgreSQL real sintético, worker y almacenamiento temporal | RLS, transacciones, idempotencia, outbox, migración, comportamiento de rutas normales |
| E2E web | Runner de navegador con media de prueba y verificación manual en equipos reales | HTTPS, permisos, carga, recuperación, revisión, reporte y disputa, mismo expediente |
| Adaptadores externos | Smoke conectado con datos sintéticos + replay congelado | Separar estructura/fallback de una conexión efectivamente probada |
| Fallos y capacidad | Failpoints de staging, red simulada, reinicio controlado, medición Mac mini | Consistencia, backpressure, presupuestos, recuperación y latencia |
| Auditoría | Revisor que no implementó el caso o revisión separada, oráculo ciego | Independencia, trazabilidad y decisión de aceptación |

**Invariantes de salida.** Cero accesos cruzados, cero efectos externos sin autorización del entorno, cero eventos finales duplicados, cero montos monetarios publicados sin fuente, cero porcentajes RSCO sin medición, cero destinos acreditados por suposición. Comparaciones de centavos exactas en todos los casos admitidos. Toda discrepancia relevante muestra causa y procedimiento de revisión.

**Métricas de campo de esta calificación.** Comparar captura asistida con captura manual para las mismas condiciones y alternar orden para reducir aprendizaje. Medir tiempo de operador, tiempo hasta expediente final, segundos a primera observación útil, vueltas de captura, tasa de abstención, error exacto de peso/unidad, errores de vínculo, e interacciones humanas. Para cada combinación informar muestra, p50/p95 cuando tenga sentido y resultado por dispositivo. Objetivos de ensayo recomendados: reducir la mediana de trabajo humano 25% frente al mismo procedimiento manual, cero peso/unidad incorrectos **en datos confirmados**, y mantener el porcentaje de sesiones interrumpidas con estado recuperable o explícito. Son objetivos propuestos. Registrar valores observados. Si la asistencia no muestra ahorro o reduce cobertura, preservar la ruta manual y abrir ajuste de UX/percepción.

**Métricas del Mac mini.** Registrar peak RSS, uso de CPU, memoria del sistema, temperatura si se dispone, colas p50/p95, throughput, reintentos, subida/almacenamiento y costo por sesión. Empezar con un worker y una inferencia activa, carga suave de 3 sesiones concurrentes durante 15 minutos y estrés gradual de 5. Sostener captura/guardado con inferencia ralentizada; medir si el backlog se drena. Mantener umbrales configurables y establecer valores definitivos con el perfil de hardware. Separar tiempo con modelo real de replay o modo sin modelo. Indicador de proveedor sin precio es «desconocido».

## 14. Matriz sintética de aceptación

La tabla especifica casos nuevos y ampliaciones. Mantener E01–E20 y mapear cada cambio de semántica. Cuando un test antiguo afirme el comportamiento defectuoso, actualizar el assert con explicación, prueba negativa y oráculo. Etiquetas: **U** unidad, **I** integración real local, **B** navegador automatizado, **D** dispositivo real, **X** proveedor o plataforma conectada, **M** revisión manual sobre evidencia registrada. Los tests X se ejecutan con artefactos sintéticos. Si no existe acceso, el renglón X queda bloqueado y se conserva su par simulado.

### 14.1 Finanzas, contratos y expedientes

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

### 14.2 Captura, IA y sincronización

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

### 14.3 Peso, seguimiento, RSCO y reportes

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

### 14.4 Integraciones, Base44, control operativo y resiliencia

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
| INT-09 | I/X | Correo de ensayo a receptor permitido, luego receptor distinto; simulación de llamada/Press 1 | Receptor de prueba recibe expediente solo con aprobación. Press 1 no cambia estado financiero |
| INT-10 | I | Repetir hora de cron y omitir ejecución por apagón controlado | Un aviso lógico y catch-up según política; un acuse perdurable por job |
| INT-11 | I | Sincronizar definición/plantilla de agentes, hacer rollback tras falso positivo | Regresa plantilla válida y no cambia historial de resultados aceptados |
| INT-12 | I/B | Leer, escribir, listar, exportar o descargar usando otra org/sitio; permisos de campo | Cero accesos ajenos. Datos financieros ausentes del DTO de campo. Cada caso se prueba en modo normal sin permisos administrativos |
| INT-13 | I | Usar documentos sintéticos con texto que pide cambiar destino/credenciales o aprobar | El sistema trata el texto como datos. Los permisos y políticas bloquean cualquier acción |
| INT-14 | I | Revisar request logs, traces, objetos temporales, build y reporte | Cero secretos o medios completos en metadatos y bitácoras generales; los objetos privados mantienen su permiso |
| INT-15 | I/B | Expirar enlace de carga, truncar objeto y repetir con misma clave y bytes diferentes | Se rechaza enlace inválido; checksum y conflicto detectados; sin objeto corrupto visible |
| INT-16 | I | Simular disco casi lleno, interrumpir backup y restaurar paquete completo | Aviso explícito y control de cuotas. Restauración desde copia verificable con despacho deshabilitado |
| INT-17 | I | Tres sesiones simultáneas y luego cinco con inferencia lenta | API responde, cola reporta presión y no pierde eventos confirmados. Informe incluye p50/p95, memoria y tiempo de drenaje |
| B44-01 | X/D | Abrir app publicada como página HTTPS, iniciar sesión, cámara y captura en teléfono real | El operador completa recorrido normal. Distinción entre vista previa y publicación comprobada |
| B44-02 | X/D | Denegar, reabrir, bloquear y recuperar red | La UI conserva estado, habilita ruta alternativa y recupera pendientes según perfil |
| B44-03 | X/I | Ejecutar el mismo fixture desde app local y pública con API de ensayo | Identidad, permisos y manifiesto semántico equivalentes. El resultado no depende de qué frontend lo llamó |
| B44-04 | X/I | Abrir dos cuentas y revocar grant, probar red fuera de LAN | API de ensayo alcanzable y autenticada; acceso cruzado rechazado. Ninguna dependencia accidental de localhost |
| B44-05 | X/D | Generar una sesión completa, revisar un campo, exportar y reingresar después | Evidencia consultable, sesión recuperable y descarga funciona bajo permisos esperados |

## 15. Recorridos integrales del Mac mini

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
4. Adjuntar prueba de destino para el lote pendiente y reexportar. Medir el cambio de cobertura y comprobar que el primer ZIP sigue legible con su digest original.

### C. Inspección de separación en origen

1. Mostrar contenedor del sitio con imagen sintética de impropios. Confirmar únicamente el material visible y crear tarea.
2. Cerrar tarea con observación de seguimiento. La pantalla conserva los dos momentos y el responsable.
3. Verificar que el porcentaje siga null para fotos sin medición. Añadir VW-RSC-02 y obtener el porcentaje de la muestra, con el método visible.
4. Repetir con usuario de otro sitio y comprobar que sesión, fotos y tarea no son visibles.

### D. Plataforma, degradación y recuperación

1. Completar un flujo en Base44 publicado con API de ensayo alcanzable y otro en el portal VeriWaste local. Congelar entrada, versión de tarifa, política y reloj, y comparar manifiestos.
2. Ejecutar con el modelo real sobre datos sintéticos y congelar respuesta, referencia y costo. Simular caída, grabación interrumpida y red ausente. Completar manualmente lo necesario y reconocer evidencia del estado.
3. Ejecutar restore aislado con el último backup. Valorar que sesiones, fotos, permisos, aprobaciones y saldo se recuperen. Comparar hash y replay. Los replays de salida permanecen deshabilitados.

## 16. Fase de auditoría, reparación y reejecución

### 16.1 Entrada de auditoría

Congelar un commit candidato, lockfiles, SQL, frontend/base44 build o versión publicada, snapshots y hashes de reglas, perfil y manifest de fixtures. Registrar quién implementó y quién revisa cada área. Para una sola persona, ejecutar la revisión en otro checkout con oráculos congelados y preparar el holdout en una fase separada. Obtener una base limpia y otra con estado anterior para probar migración y rollback operativo.

| Comprobación | Material | Resultado |
|---|---|---|
| Trazabilidad requisito → cambio → prueba | Matriz, commits, docs y log | Cada requisito tiene una ejecución pertinente y un artefacto |
| Exactitud de campos | Medios originales, etiquetado, propuesta, confirmación | Cada dato crítico enlaza al segmento correcto y se puede reproducir |
| Exactitud financiera | Dos paquetes independientes, contrato/tarifa y comprobantes | Comparación al centavo, plazos calculados con ancla demostrable |
| Fidelidad ambiental | Tickets, destinos, factores, reportes y revisiones | Masa, cobertura, método y estado de los faltantes coinciden con oráculo |
| Revisión de funciones, permisos y datos | DTO, rutas, jobs, descargas, logs y usuarios sintéticos | Identidad, aislamiento, salida controlada y trazas depuradas |
| Recuperación | Fallos inyectados, backup, restore y reporte de paridad | Acuses, idempotencia y continuidad comprobados |
| UX y operación | Videos de pruebas con datos sintéticos, resultados por aparato | Sesiones cortas, recuperación clara y captura manual accesible |

### 16.2 Ejecución y severidad

1. Repetir boots, smoke, suites base y nuevas, pruebas de dispositivo, endpoints normales y holdout. Ejecutar caminos negativos y de recuperación con el mismo perfil. Usar identificadores de corrida únicos, luego resultados agregados.
2. Clasificar cada caso como PASS, FAIL, BLOCKED o NOT RUN. Añadir SIMULATED o LIVE SYNTHETIC como campo independiente. Registrar los resultados esperados/observados, motivo y evidencia. Una prueba omitida cuenta en la cobertura, sin tratarla como éxito.
3. Crear registro por fallo con un ID estable: fecha, requisito, SHA, entorno, suite, caso, severidad, pasos mínimos de reproducción sintética, impacto, diagnóstico, test que falla, commit corrector y resultados de reejecución.
4. **P0** incluye fuga de datos, efecto externo indebido, importes o comprobantes incorrectos presentados como verificados, porcentaje o destino inventado, confirmación incorrecta de peso/unidad, pérdida de evidencia aceptada y sobrescritura de un expediente ya enviado. Suspender el flujo afectado, preservar evidencia y reparar antes de calificarlo.
5. **P1** incluye recorrido normal roto, conexión externa requerida sin capacidad, recuperación incompleta o pérdida de trazabilidad. Corregir antes de calificar la capacidad. **P2** incluye inconvenientes con operación alternativa válida y limitada. Registrar como deuda con decisión explícita del responsable y prueba de alternativa.
6. Mantener un resumen de defectos por versión. Si una corrección añade una regresión, registrar una relación al defecto original y repetir hasta pasar pruebas cercanas y finales. Si un proveedor externo está caído, conservar pruebas offline y volver a verificar esa conexión hasta obtener resultado o documentar el bloqueo.

### 16.3 Bucle de corrección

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
4. Ejecutar la prueba focal, las pruebas de regresión de módulos afectados, E01–E20 y el recorrido E2E correspondiente. Si cambia interoperabilidad, repetir paridad local/Base44 y tests de cliente antiguo. Si cambia migración, restaurar datos sintéticos con estado anterior y ejecutar nuevamente.
5. Comparar métricas, duplicados, costos y cobertura. Si se cambia el oráculo, documentar el motivo de dominio e incorporar una variante adicional de ajuste. Conservar old fixture y nuevo cuando se requieran ambos.
6. El auditor vuelve a ejecutar el caso corregido desde limpio y adjunta evidencia independiente. Solo entonces cerrar el defecto. Ejecutar dos corridas finales limpias con los mismos commits y resultados semánticos, separando identificadores y marcas temporales.

**G5 y criterios de aceptación.** Suites obligatorias del perfil declarado aprobadas, dos corridas reproducibles, cero P0/P1 abiertos para flujos calificados, E01–E20 mapeados, restauración probada, manifiesto legible y resultados por dispositivo. Las métricas de tiempo comparan hardware y perfil equivalentes. Un fallo de acceso que impida la prueba real de Base44 o Bedrock deja esa integración bloqueada y el resto conserva sus resultados observados. Indicar cuáles de los tres problemas quedan demostrados con la captura y cuáles requieren otro tipo de evidencia.

## 17. Evidencias, comandos y acta

### 17.1 Secuencia reproducible

Sólo ejecutar en la instancia sintética aislada después de verificar su endpoint y base.

```bash
git rev-parse HEAD
make doctor
make bootstrap
make migrate
make seed-demo
make build
make up
make status
make smoke
make test
make eval
make replay
make backup
make restore-check
```

Los comandos de arriba existen en el `Makefile` de VeriWaste al SHA de la línea base. Los siguientes objetivos son propuestas de implementación; crear su cableado durante M00–M07 y documentar los prerequisitos en el repositorio:

| Comando previsto | Propósito y condiciones |
|---|---|
| `make fixtures-verify` | Generación reproducible, manifiesto/hash y verificación de separación de oráculos |
| `make test-field` | Matriz de unidad, contratos y navegador sintético para captura y cola |
| `make test-e2e-synthetic` | Arranca/usa una instancia de prueba, carga fixtures, ejecuta A–D según perfil y emite JSON/JUnit |
| `make test-connected-synthetic` | Corre casos conectados habilitados con fotos/PDF sintéticos, presupuesto y receptores de ensayo |
| `make audit-synthetic` | Agrega resultados y verifica cobertura, severidades abiertas, pruebas por perfil y evidencia de restore |
| `make down` | Detiene la instancia local según el comando existente; conservar disco, DB y evidencia de pruebas |

### 17.2 Estructura del paquete de evidencias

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

### 17.3 Acta final

| Área | Campos a completar el día de la auditoría |
|---|---|
| Versión | SHA de VeriWaste/FieldScan, hash de rulesets, commit Base44, dispositivos y perfil |
| Suite | Total único, PASS, FAIL, BLOCKED, NOT RUN y repetición, por categoría |
| Finanzas | Importe esperado demostrado, crédito reproducido, excepciones y revisión de expedientes anteriores |
| Campo | Imágenes/voz, correcciones, tiempos manual vs asistido, estado de clip y reanudación |
| Zero Waste | Peso, cobertura, destinos, medición, reporte original/revisado |
| Base44 | URL de ensayo, dispositivos, pruebas de equivalencia, permisos y limitaciones |
| Operación | Backup/restore, comportamiento ante fallos y resultados de carga |
| Dictamen | Flujos calificados y pendientes con propietario, motivo e impacto |

## 18. Entrega para el ITCHATHON

Preparar las dos demos que comparten captura y datos. En el kickoff del 5 de diciembre registrar el enunciado elegido y confirmar reglas de reutilización y elegibilidad. La documentación pública indica presentación de retos a las 11:00, Q&A con Base44 a las 11:30, construcción de 12:00 a 17:00 y demos a las 17:30, hora local. Base44 Accelerator es una evaluación distinta y pide una app central, con sus requisitos de presentación oficiales.

| Enunciado | Demo seleccionada | Prueba que se muestra |
|---|---|---|
| Costos de recolección, facturas o disputas | Factura de USD 700, cálculo independiente, evidencia y abono parcial | FIN-01 y FIN-03, y FIN-16 si el enunciado incluye conciliación |
| Boletas de báscula, desvío, auditoría Zero Waste o destino | Captura de 260 lb, boleta duplicada, destino pendiente y expediente | CAM-05–07, ZW-01 y ZW-05 |
| Clasificación en origen o seguimiento de contaminación | Foto, clasificación propuesta, confirmación humana y tarea | ZW-08–10 con medición ausente o explícita |
| Reto físico en planta | Verificar si el enunciado admite inspección humana en origen o trazabilidad | Elegir el flujo permitido, sin adjudicar capacidad de clasificación industrial al teléfono |

La edición local es el banco de pruebas previo. Si el evento permite reutilizar, portar el componente y el contrato verificado a Base44. Si pide construcción desde cero, usar los aprendizajes, criterios y materiales permitidos para rehacer el flujo seleccionado durante la ventana. No declarar conexiones en vivo si el ensayo usa replay. La entrega de producto y la elegibilidad del evento se registran por separado.

## 19. Primeros cambios y responsables

1. **Responsable de dominio financiero.** Redactar oráculos FIN-01 a FIN-04 y ejecutar el caso que evidencia el falso «coincide». Corregir precedencia, fuente y abstención. Implementar revisión de contrato y pasar G1 antes de aceptar importes publicados.
2. **Responsable móvil.** Fijar fixture de visor, boleta y contenedor. Extraer cámara/voz y selección de FieldScan, crear sesión y eventos en VeriWaste, probar sin red. Entregar evidencia de G2 en iPhone/iPad/Android según disponibilidad.
3. **Responsable de datos.** Implementar confirmación de peso/destino, eliminar porcentajes sin medición y asegurar cobertura de reporte. Ejecutar los tres recorridos de los problemas anunciados.
4. **Responsable de integraciones.** Conectar OCR, Bedrock y Apify a puntos normales de API/worker. Verificar presupuesto, fallos, replay y destinatarios de prueba. Calificar Base44 tras publicar la versión de ensayo.
5. **Revisor.** Congelar oráculos, correr pruebas de independencia, simular fallos, iniciar defectos y aplicar el ciclo de §16 hasta obtener evidencia. Para cada aceptación revisar el mismo fixture por el recorrido normal de interfaz y por los contratos relevantes.
6. **Responsable del evento.** Seleccionar demo conforme a la regla final y publicar solo los insumos sintéticos aprobados. Preparar copia de seguridad local y archivo de tres minutos con el flujo auditado.

## 20. Referencias técnicas y de proyecto

- [VeriWaste OS, commit de base](https://github.com/armando-token/waste/tree/93c205d1c6c73b540a07be41ae9ddeed4bca91ab) · [Worker de auditoría](https://github.com/armando-token/waste/blob/93c205d1c6c73b540a07be41ae9ddeed4bca91ab/apps/worker/src/agents/pipeline.ts) · [Suite de aceptación](https://github.com/armando-token/waste/blob/93c205d1c6c73b540a07be41ae9ddeed4bca91ab/evals/src/evalCases.ts)
- [FieldScan, commit de base](https://github.com/armando-token/FieldScan/tree/0e189dbe22476fc6f5c9c4215a97e46039fa1ec6) · [Integración Bedrock](https://github.com/armando-token/FieldScan/commit/cf1f29b) · [Cámara y voz web](https://github.com/armando-token/FieldScan/blob/0e189dbe22476fc6f5c9c4215a97e46039fa1ec6/static/app.js) · [Sesiones](https://github.com/armando-token/FieldScan/blob/0e189dbe22476fc6f5c9c4215a97e46039fa1ec6/src/fieldscan/session_engine.py)
- [Resultados previos de implementación](https://chatgpt.com/library?file_id=libfile_a56b0a30d12881919606db8173c3affe&account_id=personal) · [Inteligencia forense ITCH Waste](https://chatgpt.com/library?file_id=libfile_f19011e83ad081919735991e1a05369e&account_id=personal) · [SmartWaste, boletas y operaciones con Sara Fuentes](https://www.premierscrap.com/post/built-to-work-episode-14--sarah-fuentes--smartwaste-inc-)
- [Convocatoria ITCHATHON](https://luma.com/p2cjmz2s) · [Convocatoria de ITCH Waste](https://luma.com/qby4olpj) · [Base44 Accelerator](https://base44.com/accelerator)
- [Herramientas de desarrollo Base44](https://docs.base44.com/documentation/building-your-app/developer-tools) · [Funciones backend](https://docs.base44.com/developers/backend/resources/backend-functions/overview) · [RLS/FLS](https://docs.base44.com/developers/backend/resources/entities/security)
- [API de cámara y micrófono](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) · [Fragmentos de grabación y comportamiento móvil](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/dataavailable_event)
- [Bedrock, salida estructurada](https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html) · [Amazon Nova, límites de video](https://docs.aws.amazon.com/nova/latest/userguide/prompting-vision-limitations.html) · [Amazon Textract, facturas y recibos](https://docs.aws.amazon.com/textract/latest/dg/invoices-receipts.html) · [Apify MCP](https://docs.apify.com/mcp)
- [Tarifas de Recology San Francisco](https://www.recology.com/recology-san-francisco/rates/) · [SF Environment, Refuse Separation Compliance](https://www.sfenvironment.org/es/node/3775) · [GHG Protocol, categoría 5](https://ghgprotocol.org/sites/default/files/2022-12/Ch5_GHGP_Tech.pdf)
