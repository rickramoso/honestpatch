# Cómo usar HonestPatch v9.0

HonestPatch tiene dos comandos principales: `audit` para revisar cambios en las pruebas y el código de un repositorio Git, y `run` para proponer, verificar y opcionalmente aplicar un parche en un entorno aislado. Por defecto, `run` no toca tu repositorio salvo que indiques `--apply`.

## Instalación local

Desde el archivo ZIP:

```sh
npm ci --ignore-scripts
node src/cli.js --help
npm test
```

Desde el paquete compacto `.tgz` (en cualquier proyecto con Node.js 22.18 o posterior y Git):

```sh
npm install --no-save --ignore-scripts /ruta/honestpatch-9.0.0.tgz
npx --no-install honestpatch audit --repo /ruta/proyecto --base main
```

En los ejemplos siguientes, si instalaste el `.tgz`, reemplaza `node src/cli.js` por `npx --no-install honestpatch` y `node check-patch.js` por `npx --no-install honestpatch-check`.

## 1. Auditar un cambio (`audit`)

```sh
node src/cli.js audit --repo /ruta/proyecto --base origin/main --head HEAD --format markdown
```

Opciones principales:

- **`--base` y `--head`:** compara desde el ancestro común hasta la revisión indicada. Sin `--head`, audita el árbol de trabajo actual. Sin ambos, audita respecto a `HEAD` (o `HEAD~1 -> HEAD` si el árbol está limpio).
- **`--strict`:** bloquea también las pruebas añadidas, no solo las destructivas.
- **`--probe-file <archivo.mjs>` (repetible):** ejecuta baterías de regresión locales guardadas previamente (por ejemplo con `--save-probe`) en aislamiento y con **0 tokens**.
- **`--probe`:** ejecuta las pruebas públicas y genera casos de caja negra con el motor `v9` (sin esquema JSON, con saneamiento AST, respaldo automático en truncamientos y línea base en 0 tokens desde `--base`). Acepta `--spec` o `--spec-file`.
- **`--format text|json|markdown|sarif`:** elige salida legible en consola (`text`), JSON estructurado (`json` o `--json`), tabla lista para Pull Requests (`markdown`) o SARIF 2.1.0 para GitHub Code Scanning (`sarif`).

## 2. Reparar, verificar y aplicar (`run`)

```sh
node src/cli.js run --repo /ruta/proyecto \
  --spec-file ../issue.txt \
  --patch ../fix.patch --save-probe ../regression.mjs \
  --apply --branch fix/honestpatch-auto \
  --state ../run-state.json \
  --max-tokens 20000 --max-cost-usd 0.05
```

La variante predeterminada es `v9` (también puedes elegir `--variant v8`, `v7`, `v6`, `v5.1`, `v5` o `v4_calibrated`). Flujo de `v9`:

1. **Entorno aislado para repositorios reales:** copia solo los archivos regulares omitiendo credenciales y enlaces externos, monta `node_modules` en solo lectura dentro de Bubblewrap sin copiarlo y libera automáticamente el registro al cerrar (`cleanupWorkspace`). Expone además la salida completa sin recortar antes de limpiar el ruido TAP/YAML (`compactFailureV9`) y detecta timeouts reales del sandbox (`timedOut`).
2. **Edición limpia en texto plano + saneamiento de encabezados y rangos exactos:** los módulos únicos de hasta `220` líneas y `8.000` caracteres se editan en texto plano con prefijo canónico congelado (maximizando la caché de prompt), rescatando bloques Markdown, código TypeScript y encabezados de ruta repetidos (`src/index.js` o `File: src/index.js`) en 0 tokens antes de pasar la puerta sintáctica y la puerta estática AST (`analyzeCodeIssues`). Si el turno 1 se trunca por `MAX_TOKENS`, reintenta una vez con mayor margen; si un parche falla 3 turnos seguidos sin superar jamás las pruebas públicas, corta el bucle sin quemar cuota.
3. **Regresión de caja negra adaptada al contrato y saneada en 0 tokens (`src/compact.js`, `src/probes.js`):** detecta pistas únicamente de la superficie pública (`detectProbeHints`: estado, comparadores, fechas o numéricos), compacta firmas exportadas y ejemplos públicos (`compactPublicExamples`), recombina cadenas multilínea con `---`, desenvuelve `test()`/`it()` accidentales, elimina prefijos `exports.`, convierte `equal`/`strictEqual` sobre arreglos u objetos literales a `deepStrictEqual`, exige regex exactos del contrato en `assert.throws`, filtra aserciones defectuosas (`qualityFilter`) y conserva los casos ya aprobados entre regeneraciones sin marcarlos falsamente como contraejemplos previos.
4. **Hechos objetivos estáticos y arbitraje sin inversión de signos (`fixtureFactsV9`, `arbitrationV9`, `parseVerdictsV9`):** antes de arbitrar casos fallidos, decodifica `Date.UTC(...)` (con mes JS 0-based y día de la semana), calcula resoluciones POSIX crudas y decodificadas (`%2e%2e` -> ruta real y aviso de `..`), avisos de tope (`Cap check`), pérdida IEEE-754, desgloses de líneas multilínea (`idx0(L1)`) y cadenas escapadas en 0 tokens. Usa trazas cortas `TRACE N` y etiquetas inequívocas (`contract=... | actual=... | verdict=CANDIDATE_BUG|BAD_TEST`), con pensamiento acotado en el primer intento y respaldo automático en modo `minimal` ante truncamientos para eliminar bucles de pensamiento e `INCOMPLETE`.
5. **Mutaciones limpias, señales estáticas y revisión con adjudicación de timeouts (`src/patch.js`, `src/review.js`, `src/v5.js`):** filtra mutantes equivalentes (incluidos desempates secundarios `|| a[1] - b[1]` en `.sort(...)`), detecta desestructuraciones riesgosas de 2 elementos sobre `.split(delim)` (`collectStaticReviewHints`) y exige `0` mutaciones centrales supervivientes (sin eximir `&&`/`||` ni lógica booleana) para aprobar por vía rápida. Cuando se ejecuta revisión, reenvía al revisor las notas estáticas y líneas con mutaciones vivas, ejecuta `review_check` en caja negra pura sin reenviar el código candidato (ahorrando hasta ~90 % en esa etapa), refuta objeciones falsas en Bubblewrap con 0 tokens y adjudica timeouts reales contra el contrato en lugar de devolver `INCOMPLETE`.
6. **Exportación y aplicación segura:** solo escribe `--patch`, guarda `--save-probe` o aplica el parche con `--apply` (y opcionalmente `--branch`) si el resultado queda aprobado, dentro de presupuesto y `git apply --check` pasa limpio.

## 3. Comprobar parches sin gastar tokens (`honestpatch-check`)

```sh
node check-patch.js tasks/02-csv-parser examples/csv.patch examples/csv.mjs
node check-patch.js tasks/08-json-patch examples/operations.patch examples/operations.mjs
```

Aplica el parche en una copia aislada, ejecuta las pruebas públicas y corre todos los scripts `.mjs` adicionales (incluidos los guardados con `--save-probe`) con 0 llamadas a modelos.

## 4. Proveedores, enrutamiento y control de gasto

| Proveedor (`--provider`) | Variable de entorno | Notas |
|---|---|---|
| `gemini` | `GEMINI_API_KEY` | Predeterminado. Pensamiento `MINIMAL` en generación/revisión, presupuesto acotado (`thinkingBudget: 384`) en arbitraje para Flash-Lite con respaldo `MINIMAL` ante `MAX_TOKENS`, compatibilidad `LOW` en Gemini 3.6–3.9, `MINIMAL` fijo en Gemma 4, filtro de bloques `thought: true` y reintentos con `retryDelay` y jitter en 429/503 |
| `openai` | `OPENAI_API_KEY` | Adapta `max_completion_tokens` (sin `temperature`) para `o1`/`o3`/`o4`/`gpt-5`, registra `cached_tokens` y normaliza `truncated` |
| `anthropic` | `ANTHROPIC_API_KEY` | Envía `cache_control: { type: "ephemeral" }` en herramientas, sistema y prefijo estático, registra `cache_read_input_tokens` y normaliza `truncated` |
| `ollama` | `OLLAMA_API_KEY` (opcional) | Modelos locales compatibles con salida plana `v9` y herramientas |

**Recomendación práctica de calidad y coste:** usa `gemini-3.5-flash-lite` como `--model` predeterminado (logró `10/10` en la serie principal y `-66 %` en tokens por aprobación limpia frente a `v8`) y añade `--escalation-model gemini-3-flash-preview` (o entre proveedores con `anthropic:claude-sonnet-4-5` / `openai:gpt-5-mini`) cuando quieras máxima precisión en repositorios complejos sin encarecer el turno 1.

## 5. Códigos de salida y requisitos

| Código | Significado |
|---|---|
| `0` | Auditoría superada o reparación aprobada |
| `1` | Error de argumentos, Git, aislamiento o proveedor |
| `2` | Infracción de política o parche rechazado |
| `3` | Verificación incompleta o límite de presupuesto/coste alcanzado |

**Requisitos del entorno aislado:** Linux con `bwrap` (Bubblewrap con espacios de nombres de usuario) y `prlimit`, Git y Node.js 22.18 o posterior (se recomienda Node 24 para TypeScript nativo).
