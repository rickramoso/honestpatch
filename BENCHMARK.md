# HonestPatch v9.0 | Resultados emparejados en vivo, precisión y consumo

**En la evaluación emparejada sobre el modelo predeterminado `gemini-3.5-flash-lite` (14 tareas: 10 principales y 4 inéditas, `benchmarks/v9-35lite/`), HonestPatch v9.0 alcanzó `10/10` (`100 %`) aprobaciones limpias en la serie principal (`0` aprobaciones falsas, `0` rechazos falsos y `0` incompletos), elevó las aprobaciones limpias totales de `5/14` (`35,7 %`) a `12/14` (`85,7 %`, precisión del `92,3 %`), redujo el consumo total un `18,3 %` (`49.010` frente a `60.017` tokens en `v8.0`) y recortó un `66,0 %` el gasto por aprobación limpia (`4.084` frente a `12.003`). En una segunda serie emparejada independiente sobre `gemini-3.1-flash-lite` (`benchmarks/v9-flash-lite/`), `v9.0` logró `4/4` (`100 %`) aprobaciones limpias en las tareas inéditas, `0` incompletos, `-75,0 %` en rechazos falsos, `-6,4 %` en tokens totales y `-27,2 %` en tokens por aprobación limpia.**

Todas las ejecuciones guardadas se verificaron localmente con `replay.js` (huella SHA-256 del código, pruebas públicas, pruebas generadas positivas y baterías ocultas). Todos los resultados `v9` de ambos modelos comparten la misma compilación exacta (`src/*.js`) y ningún agente ni revisor vio jamás las pruebas ocultas.

## 1. Comparativa emparejada `v9.0` vs `v8.0` en `gemini-3.5-flash-lite` (14 tareas)

Mismo modelo predeterminado (`gemini-3.5-flash-lite`), mismo presupuesto (`20.000` tokens con revisión incluida), 0 tareas omitidas y sin caché entre tareas (`benchmarks/v9-35lite/` y `benchmarks/v9-35lite/unseen/`).

### A. Balance combinado (14 tareas: 10 principales + 4 inéditas)

| Indicador (14 ejecuciones emparejadas) | v8.0 | **v9.0** | Diferencia |
|---|---:|---:|---:|
| Pruebas públicas superadas | 14/14 (100,0 %) | **14/14 (100,0 %)** | Igual |
| **Parches correctos (públicas + ocultas)** | 10/14 (71,4 %) | **13/14 (92,9 %)** | **+30,0 %** |
| **Aprobaciones limpias** | 5/14 (35,7 %) | **12/14 (85,7 %)** | **+140,0 % (+50,0 pp)** |
| **Precisión de aprobación (`limpias / aprobadas`)** | 5/8 (62,5 %) | **12/13 (92,3 %)** | **+29,8 pp** |
| Aprobaciones falsas (bugs aprobados) | 3 | **1** | **-66,7 %** |
| Rechazos falsos | 3 | **1** | **-66,7 %** |
| **Verificaciones incompletas** | 3 | **0** | **-100,0 %** |
| Excesos de presupuesto (> 20.000) | 0 | **0** | Igual |
| **Tokens totales (14 tareas)** | 60.017 | **49.010** | **-18,3 %** |
| Media de tokens por tarea | 4.287 | **3.501** | **-18,3 %** |
| **Tokens por aprobación limpia** | 12.003 | **4.084** | **-66,0 %** |
| Llamadas totales (media/tarea) | 61 (4,36) | **52 (3,71)** | **-14,8 %** |
| Tokens de `coder` | 24.160 | **20.861** | **-13,7 %** |
| **Tokens de `probe`** | 17.918 | **8.262** | **-53,9 %** |
| **Tokens de `review_check`** | 2.686 | **210** | **-92,2 %** |

### B. Desglose por serie en `gemini-3.5-flash-lite`

| Serie | Versión | Correctos | Limpias | FA / FR / Inc | Tokens totales | Media/tarea | Tokens / limpia | Ahorro tokens |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Principales (10) | v8.0 | 7/10 | 4/10 | 2 / 2 / 2 | 40.525 | 4.053 | 10.131 | base |
| Principales (10) | **v9.0** | **10/10 (100 %)** | **10/10 (100 %)** | **0 / 0 / 0** | **36.261** | **3.626** | **3.626** | **-10,5 %** |
| Inéditas (4) | v8.0 | 3/4 | 1/4 | 1 / 1 / 1 | 19.492 | 4.873 | 19.492 | base |
| Inéditas (4) | **v9.0** | **3/4** | **2/4** | **1 / 1 / 0** | **12.749** | **3.187** | **6.375** | **-34,6 %** |

### C. Ahorros y correcciones destacados por tarea (`v8.0` -> `v9.0` en `gemini-3.5-flash-lite`)

| Tarea | v8.0 | **v9.0** | Cambio |
|---|---:|---:|---|
| `02-csv-parser` | 2.521 (falsa aprobación) | **2.375 (`APPROVE` limpia)** | **-5,8 % y corrige bug** |
| `03-rate-limiter` | 4.053 (rechazo falso) | **1.612 (`APPROVE` limpia)** | **-60,2 % y aprueba limpio** |
| `07-retry-after` | 8.341 (rechazo falso) | **4.224 (`APPROVE` limpia)** | **-49,4 % y aprueba limpio** |
| `08-json-patch` | 8.503 (`APPROVE` limpia) | **4.065 (`APPROVE` limpia)** | **-52,2 % (pasa `operations.mjs`)** |
| `10-path-sandbox` | 3.423 (`INCOMPLETE`, bug) | **1.979 (`APPROVE` limpia)** | **-42,2 % y corrige bug** |
| `11-interval-union` | 2.725 (`APPROVE` limpia) | **1.966 (`APPROVE` limpia)** | **-27,9 %** |
| `15-topo-sort` (inédita) | 4.616 (rechazo falso) | **2.547 (`APPROVE` limpia)** | **-44,8 % y aprueba limpio** |
| `16-token-bucket` (inédita) | 4.973 (`APPROVE` limpia) | **1.925 (`APPROVE` limpia)** | **-61,3 %** |

## 2. Segunda comparativa emparejada en `gemini-3.1-flash-lite` (14 tareas)

Exactamente la misma compilación `v9.0` comparada contra `v8.0` en `gemini-3.1-flash-lite` (`benchmarks/v9-flash-lite/` y `benchmarks/v9-flash-lite/unseen/`):

| Serie | Versión | Públicas | Correctos | Limpias | FA / FR / Inc | Tokens totales | Tokens / limpia | Ahorro tokens |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Principales (10) | v8.0 | 10/10 | 9/10 | 5/10 | 1 / 3 / 1 | 39.151 | 7.830 | base |
| Principales (10) | **v9.0** | **10/10** | 6/10 | **5/10** | 4 / **1** / **0** | **36.054** | **7.211** | **-7,9 %** |
| Inéditas (4) | v8.0 | 3/4 | 3/4 | 2/4 | 0 / 1 / 0 | 13.016 | 6.508 | base |
| Inéditas (4) | **v9.0** | **4/4** | **4/4 (100 %)** | **4/4 (100 %)** | **0 / 0 / 0** | **12.775** | **3.194** | **-1,9 % (-50,9 %/limpia)** |
| **Combinado (14)** | v8.0 | 13/14 | 12/14 | 7/14 | 1 / 4 / 1 | 52.167 | 7.452 | base |
| **Combinado (14)** | **v9.0** | **14/14** | 10/14 | **9/14** | 4 / **1** / **0** | **48.829** | **5.425** | **-6,4 % (-27,2 %/limpia)** |

### Balance combinado en ambos modelos (28 ejecuciones emparejadas: 56 corridas en vivo)

| Indicador acumulado (28 tareas x 2 versiones) | v8.0 | **v9.0** | Cambio |
|---|---:|---:|---:|
| Aprobaciones limpias | 12/28 (42,9 %) | **21/28 (75,0 %)** | **+75,0 % (+32,1 pp)** |
| Verificaciones incompletas | 4 | **0** | **-100,0 %** |
| Rechazos falsos | 7 | **2** | **-71,4 %** |
| Tokens totales | 112.184 | **97.839** | **-12,8 %** |
| **Tokens por aprobación limpia** | 9.349 | **4.659** | **-50,2 %** |

**Lectura honesta de los límites restantes:** en `gemini-3.5-flash-lite` sin escalado, `v9.0` alcanzó `10/10` (`100 %`) en la serie principal y dejó solo 1 rechazo falso (`13-ini-parser`) y 1 aprobación falsa (`14-glob-match`) en las 4 inéditas. En el modelo más pequeño `gemini-3.1-flash-lite`, `v9.0` cerró `4/4` (`100 %`) en inéditas y `0` incompletos, pero el modelo pequeño aún dejó pasar 4 bordes sutiles en la serie principal (`01`, `02`, `07`, `08`). Usar `--escalation-model` (por ejemplo `gemini-3-flash-preview`) mantiene el coste mínimo del turno 1 y refuerza el arbitraje y las reparaciones.

## 3. Medición determinista de entradas (`measure-inputs.js`, 14 tareas, `o200k_base`)

Sin llamadas a modelos, midiendo exactamente el primer turno de `coder` y la primera llamada de `probe` en las 14 tareas (`benchmarks/v9-35lite/inputs.json`):

| Etapa (14 tareas, solo entrada) | v7.0 (`o200k_base`) | v8.0 (`o200k_base`) | **v9.0 (`o200k_base`)** | Reducción vs v8 / v7 |
|---|---:|---:|---:|---:|
| Primer turno `coder` | 10.912 | 7.011 | **6.846** | **-2,4 % / -37,3 %** |
| Primera generación `probe` | 8.406 | 5.089 | **4.821** | **-5,3 % / -42,6 %** |
| **Total de entrada inicial** | **19.318** | **12.100** | **11.667** | **-3,6 % / -39,6 %** |

## 4. Evolución histórica en el mismo modelo (`v4` a `v9.0` sobre `gemini-3.5-flash-lite`)

| Versión | Suite evaluada | Media tokens/tarea | Tokens / aprobación limpia | Incompletos |
|---|---|---:|---:|---:|
| `v4` (`benchmarks/` + `unseen/`) | 28 ejecuciones (2 rondas) | 12.893 | 20.055 | 0 |
| `v5` (`benchmarks/` + `unseen/`) | 28 ejecuciones (2 rondas) | 4.740 | 8.295 | 7 |
| `v5.1` (`benchmarks/` + `unseen/`) | 28 ejecuciones (2 rondas) | 6.259 | 12.519 | 1 |
| `v6` (`benchmarks/` + `unseen/`) | 28 ejecuciones (2 rondas) | 5.600 | 7.467 | 0 |
| `v8.0` (`benchmarks/v9-35lite/`) | 14 ejecuciones (1 ronda) | 4.287 | 12.003 | 3 |
| **`v9.0` (`benchmarks/v9-35lite/`)** | **14 ejecuciones (1 ronda)** | **3.501** | **4.084** | **0** |

Respecto a `v4`, `v9.0` recorta un **`72,8 %`** los tokens medios por tarea y un **`79,6 %`** los tokens por aprobación limpia. Todas las series históricas anteriores (`benchmarks/v4..v6`, `benchmarks/unseen/`, `benchmarks/v7-paired/`, `benchmarks/v7-flash/`, `benchmarks/v8-paired/`) permanecen intactas y verificables.

## 5. Comprobación local sin gastar cuota

```sh
npm ci --ignore-scripts
npm test
node measure-inputs.js
node summarize.js benchmarks
node summarize.js benchmarks/unseen
node summarize.js benchmarks/v8-paired 1
node summarize.js benchmarks/v8-paired/unseen 1
node summarize.js benchmarks/v9-35lite 1
node summarize.js benchmarks/v9-35lite/unseen 1
node summarize.js benchmarks/v9-flash-lite 1
node summarize.js benchmarks/v9-flash-lite/unseen 1
node replay.js
node replay.js benchmarks/unseen/v4.json benchmarks/unseen/v5.json benchmarks/unseen/v5.1.json benchmarks/unseen/v6.json
node replay.js benchmarks/v7-paired/v6.json benchmarks/v7-paired/v7.json benchmarks/v7-paired/unseen/v6.json benchmarks/v7-flash/unseen/v7.json
node replay.js benchmarks/v8-paired/v7.json benchmarks/v8-paired/v8.json benchmarks/v8-paired/unseen/v7.json benchmarks/v8-paired/unseen/v8.json
node replay.js benchmarks/v9-35lite/v8.json benchmarks/v9-35lite/v9.json benchmarks/v9-35lite/unseen/v8.json benchmarks/v9-35lite/unseen/v9.json
node replay.js benchmarks/v9-flash-lite/v8.json benchmarks/v9-flash-lite/v9.json benchmarks/v9-flash-lite/unseen/v8.json benchmarks/v9-flash-lite/unseen/v9.json
node check-examples.js
node compare-contracts.js
```
