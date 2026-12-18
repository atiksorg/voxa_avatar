# AGENT.md — Правила доработки плагина `@voxa/avatar-plugin`

> **Важно:** Эта папка является изолированным переносимым плагином. Она передаётся в другой проект для доработки аватара, рендеринга, мимики и физики липсинка, а затем **целиком копируется обратно** в основное приложение по пути `packages/avatar-plugin/`.
>
> Главная цель: после возврата этой папки в основной проект **всё должно собраться и заработать сразу**, без единой правки кода в хост-приложении (веб-интерфейс, бэкенд REST/WS API, `AdminPhysicsLab`, тонкий SDK `avatar_engine.js`, Chrome-расширение).

---

## 1. Структура папки и зоны ответственности

```text
avatar-plugin/
├── AGENT.md                  # Этот файл правил (сохраняй актуальным при добавлении опциональных полей)
├── package.json              # Точки входа (./contracts, ./lipsync, ./renderer)
├── index.ts                  # Реэкспорт ./contracts
├── contracts/                # ЕДИНЫЙ КОНТРАКТ (типы, дефолты, валидаторы — без сети и без БД)
│   ├── pose.ts               # AvatarPose, TimedPoseFrame, StrictTimedPoseFrame, RenderMotionState, REST_POSE
│   ├── physics.ts            # MotionPhysicsConfig, DEFAULT_MOTION_PHYSICS, sanitizeMotionPhysics, mergeMotionPhysics
│   ├── appearance.ts         # AvatarAppearanceConfig, пресеты слоёв, sanitizeAvatarAppearance, cloneAvatarAppearance
│   ├── plugin.ts             # Интерфейсы плагина, AvatarTransportAdapter, AvatarEngineInstance, LipSyncEnginePlugin
│   └── index.ts              # Общий экспорт контрактов
├── lipsync/                  # ВЫЧИСЛИТЕЛЬНОЕ ЯДРО ЛИПСИНКА (только сервер / Node)
│   ├── core/lipsync_core.cjs # Движок фонем, коартикуляции, аудио-анализа и 240 Hz пружин губ
│   └── index.ts              # Чистые функции текст/фонемы/аудио -> кадры и StreamingAudioLipSyncSession
├── renderer/                 # БРАУЗЕРНЫЙ РЕНДЕР АВАТАРА (только браузер: WebGL2/WebGL/Canvas2D)
│   ├── index.ts              # Класс AvatarEngine (без хардкода URL хоста и без глобального window.AvatarEngine)
│   ├── player/posePlayer.ts  # Таймлайн-плеер, бинарная интерполяция кадров, WS-приёмник, вызов transport
│   ├── renderer/             # portraitRenderer.ts, webglPipeline.ts (шейдеры, буферы, частицы)
│   ├── layers/               # archetypeMorph, surfaceLayer, hairLayer, facialHairLayer, glassesLayer
│   ├── surfaceData.ts        # Геометрия/маска базового портрета
│   ├── math.ts               # Математические хелперы и seeded RNG
│   └── types.ts              # Внутренний тип AvatarPoint + реэкспорт контрактов
└── tests/
    └── contract.test.ts      # Контрактные тесты совместимости (ОБЯЗАТЕЛЬНО прогонять перед сдачей)
```

---

## 2. Что МОЖНО и нужно свободно улучшать

Ты можешь полностью перерабатывать внутреннюю реализацию в следующих областях:

1. **Физика и точность липсинка (`lipsync/`)**:
   - Математику пружинно-демпферной системы (челюсть, губы, уголки рта, смычки `M/B/P`, прикус `F/V`, округление `O/U`).
   - Коартикуляцию между фонемами, длительности, ударения, обработку пауз и тишины.
   - Акустический анализ WAV/PCM и стриминга (`StreamingAudioLipSyncSession`) — извлечение формант, энергии, переходов, подавление шумовых всплесков.
   - Можешь заменить `lipsync/core/lipsync_core.cjs` на чистый TypeScript-модуль (или улучшить существующий), если сохранён внешний API `lipsync/index.ts`.

2. **Визуализация и механика отображения аватара (`renderer/`)**:
   - WebGL-шейдеры (`renderer/webglPipeline.ts`), освещение, глубину, антиалиасинг, плавность и FPS.
   - Деформацию губ, рта, зубов/полости рта, челюсти, щёк и подбородка в `renderer/portraitRenderer.ts`.
   - Качество процедурных слоёв внешности (`renderer/layers/*`): волосы, борода, очки, морфинг архетипов, проекция фото-текстуры.
   - Вторичную мимику в `renderer/index.ts`: моргание, взгляд (`setGaze`), улыбка, микродвижения головы, дыхание, реакция на энергию голоса (`power`).
   - Таймлайн-интерполяцию и сглаживание стыков стриминговых чанков в `renderer/player/posePlayer.ts`.

---

## 3. Жёсткие запреты и инварианты (НЕЛЬЗЯ нарушать)

### 3.1. Полная автономность (Zero External Dependencies)
- **НЕ ИМПОРТИРУЙ ничего за пределами этой папки.** Никаких путей вроде `../../back/...`, `../../front/...`, `../../src/...`, `../../shared/...`. Все внутренние импорты — строго относительные внутри `avatar-plugin/`.
- **НЕ ДОБАВЛЯЙ сторонние npm-пакеты** (Three.js, lodash, axios и т. п.) без явного согласования с владельцем основного проекта — в основном проекте этих пакетов может не быть, и сборка сломается. Используй только стандартные Web API (WebGL, Canvas2D, WebSocket, ImageBitmap, performance.now) и встроенные модули Node (`node:module`, `node:url`, `Buffer`) в `lipsync/`.
- **НЕ ПРИВЯЗЫВАЙСЯ к `process.cwd()`** для поиска файлов внутри плагина. Все локальные ресурсы (например `./core/lipsync_core.cjs`) всегда разрешай относительно `import.meta.url` через `fileURLToPath(new URL('./...', import.meta.url))`.
- **НЕ ХАРДКОДЬ бизнес-логику хоста:** никаких URL (`/api/v1/...`), API-ключей, `localStorage`, `process.env`, SQL/БД, React-компонентов или записи в `window.AvatarEngine` внутри этой папки. Сетевое взаимодействие в `renderer/` допустимо только через переданный извне `options.transport: AvatarTransportAdapter`.

### 3.2. Строгая изоляция `renderer/` от `lipsync/` и Node.js
- Папка `renderer/` собирается `esbuild` в браузерный IIFE-бандл (`platform: 'browser'`) для веба и Chrome-расширения.
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО** импортировать `../lipsync/...` или любые `node:*` модули внутри `renderer/` и `contracts/`.
- В бандле `renderer/` не должны появляться серверные словари фонем/транслитерации (в основном проекте есть автоматический тест на отсутствие слов `anyascii`, `syllabify`, `coarticulation`, `diphthong` в клиентском SDK).

### 3.3. Совместимость модульных систем (ESM + TypeScript + Bundlers)
- Внутри `contracts/` и `lipsync/` используй относительные импорты с расширением **`.js`** (например `import { REST_POSE } from '../contracts/pose.js'`), чтобы файлы одинаково успешно запускались в Node ESM (`tsx`), проверялись через `tsc --noEmit` и собирались через `Vite` и `esbuild`.
- Не используй `require()` внутри `renderer/`. В `lipsync/` при необходимости `require` для `.cjs` используй `createRequire(import.meta.url)`.
- Пиши строгий TypeScript без ошибок при `tsc --noEmit` (без `any` в публичных контрактах).

### 3.4. Неприкосновенность публичного контракта (`contracts/`)
**Нельзя удалять, переименовывать или менять типы обязательных полей и сигнатур:**

1. **Точки входа (пути файлов):**
   - `contracts/index.ts`, `contracts/pose.ts`, `contracts/physics.ts`, `contracts/appearance.ts`, `contracts/plugin.ts`
   - `lipsync/index.ts`
   - `renderer/index.ts`

2. **Кадр позы (`TimedPoseFrame` / `StrictTimedPoseFrame` / `AvatarPose`):**
   - Обязательные поля кадра: `atMs`, `open`, `jaw`, `wide`, `pucker`, `seal`, `bite`, `key`, `power`.
   - Инварианты значений:
     - Все числовые каналы (`open`, `jaw`, `wide`, `pucker`, `seal`, `bite`, `power`) обязаны быть конечными числами (`Number.isFinite`), **без `NaN` и `Infinity`**: каналы `open`, `jaw`, `pucker`, `seal`, `bite`, `power` в `[0, 1]` (допустим запас до `1.6` при `intensity > 1`), а `wide` — знаковый канал (`[-1, 1]`, отрицательные значения соответствуют сужению уголков рта).
     - `atMs` — неотрицательное целое число, **монотонно неубывающее** (`frames[i].atMs >= frames[i - 1].atMs`).
     - В `StreamingAudioLipSyncSession` при вызове `reset()` таймлайн обязан сбрасываться на `0` для следующей реплики (barge-in).

3. **Конфигурация физики (`MotionPhysicsConfig`):**
   - Обязаны сохраниться все 14 полей (`original`, `smoothness`, `intensity`, `softness`, `leadMs`, `lipLeadRatio`, `jawMix`, `jawOmega`, `lipOmega`, `spreadOmega`, `sealStrength`, `sealReleaseMs`, `cornerCoupling`, `biteTuck`) и пресеты `smoothness`: `'natural' | 'cinematic' | 'crisp' | 'raw'`.
   - `sanitizeMotionPhysics(input, base)` и `mergeMotionPhysics(globalConfig, override, smoothnessOverride)` обязаны принимать частичные/невалидные объекты и безопасно клампить значения в допустимые границы.

4. **Конфигурация внешности (`AvatarAppearanceConfig`):**
   - Обязаны сохраниться `schemaVersion: 1`, слои `archetype`, `hair`, `facialHair`, `glasses`, `geometry`, `surface`, `extensions?.photoRig`.
   - `sanitizeAvatarAppearance` обязан продолжать блокировать небезопасные URL текстур (разрешены только `data:image/(png|jpeg|webp);base64,...` в пределах `MAX_TEXTURE_DATA_URL_LENGTH`, SVG/javascript строго запрещены).

5. **Публичные экспорты `lipsync/index.ts`:**
   - `getEngineVersion`, `getSupportedLanguages`, `getSupportedVisemes`, `getSupportedSmoothnessPresets`, `detectLanguage`
   - `generateTextLipSync`, `generateTextLipSyncWithWordTimings`, `generatePhonemeLipSync`, `generateAudioLipSync`
   - `StreamingAudioLipSyncSession`, `createStreamingAudioLipSyncSession`, `defaultLipSyncPlugin`
   - `SMOOTHNESS_PRESETS`, `normalizeSmoothness`, `DEFAULT_MOTION_PHYSICS`, `sanitizeMotionPhysics`
   - Языки обязаны включать как минимум `en`, `ru`, `kk` (и корректный `detectLanguage` для них).
   - Сглаживание `natural` и `cinematic` обязано реально уменьшать джиттер относительно `raw`, при этом сохраняя чёткие смычки на `M/B/P` (`seal > 0.72` и `open < 0.08`) и плавный возврат в покой на тишине.

6. **Публичный API `renderer/index.ts` (`AvatarEngine` и `PosePlayer`):**
   - Статические поля `AvatarEngine`: `version`, `languages`, `visemes`, `smoothnessPresets`, `defaultAppearance`.
   - Методы экземпляра: `run`, `suspend`, `connect`, `disconnect`, `start`, `pushText`, `end`, `stop`, `pause`, `resume`, `loadFrames`, `pushFrames`, `speakText`, `sample`, `tick`, `ingest`, `render`, `setMotionPhysics`, `setAppearance`, `getAppearance`, `loadProfile`, `setGaze`, `setTint`, `setTexture`, `on`, `stats`, `destroy`.
   - Вызов `new AvatarEngine(canvas, { autoplay: false })` должен работать без запуска RAF (используется в лаборатории покадрового превью).

---

## 4. Как безопасно расширять функциональность (Backward-Compatible Rules)

Если для улучшения качества губ или аватара тебе нужны **новые параметры**:

- **Новые каналы мимики** (например `tongue?: number`, `cheekPuff?: number`, `lipRoll?: number`):
  - Добавляй в `TimedPoseFrame` и `AvatarPose` строго как **опциональные (`?`)**.
  - В `renderer/` всегда читай их с fallback `pose.tongue ?? 0`, чтобы старые кадры без этого поля рендерились корректно.
- **Новые параметры физики** (например `coarticulation?: number`):
  - Добавляй в `MotionPhysicsConfig` как опциональные с дефолтом в `DEFAULT_MOTION_PHYSICS` и обработкой в `sanitizeMotionPhysics`.
  - Старые сохранённые JSON-конфиги из базы данных хоста без этого поля должны валидироваться без ошибок.
- **Новые стили/поля внешности**:
  - Добавляй через `extensions` или опциональные поля с дефолтами в `sanitizeAvatarAppearance`, не ломая существующие пресеты и `schemaVersion: 1`.
- **Документируй новые опциональные параметры** коротким списком в конце этого файла (раздел «Журнал расширений»), чтобы владелец основного проекта знал, какие новые ползунки можно добавить в `AdminPhysicsLab` или UI.

---

## 5. Как использовать плагин в другом приложении для разработки и отладки

В тестовом/стороннем приложении:
1. Положи эту папку куда удобно (например `packages/avatar-plugin/`).
2. На клиенте импортируй рендер напрямую:
   ```ts
   import { AvatarEngine } from './packages/avatar-plugin/renderer/index.js';
   const engine = new AvatarEngine(canvas, { autoplay: true });
   engine.loadFrames(frames, { durationMs });
   ```
3. На сервере (или в локальном Node-скрипте / dev-эндпоинте) импортируй расчёт липсинка:
   ```ts
   import {
     generateTextLipSync,
     generateAudioLipSync,
     createStreamingAudioLipSyncSession,
   } from './packages/avatar-plugin/lipsync/index.js';
   ```
4. Не модифицируй код плагина под специфику стороннего тестового приложения — любую обвязку (UI, кнопки, HTTP-роуты, тестовые аудио-файлы) держи **снаружи** папки `avatar-plugin/`.

---

## 6. Обязательный чеклист перед возвратом папки владельцу

Перед тем как завершить работу и передать папку обратно, **обязательно выполни все пункты**:

1. **Прогони контрактные тесты** (из корня проекта или изнутри папки плагина):
   ```bash
   npx tsx tests/contract.test.ts
   ```
   Все тесты должны завершиться со статусом `PASS` (0 ошибок).
2. **Проверь изоляцию импортов:**
   - Внутри всей папки нет импортов, выходящих за пределы `avatar-plugin/` (`../` не поднимается выше корня плагина).
   - Внутри `renderer/` и `contracts/` нет импортов `lipsync/` и нет `node:*`.
3. **Проверь типы и браузерную сборку:**
   - Нет ошибок TypeScript (`tsc --noEmit`).
   - `renderer/index.ts` чисто собирается браузерным бандлером (`esbuild` / `vite`) без Node-полифилов.
4. **Очисти папку от мусора:**
   - Убедись, что внутри `avatar-plugin/` нет `node_modules/`, `dist/`, `.env`, временных логов или тестовых медиафайлов.
5. **Обнови раздел «Журнал расширений» ниже**, если добавил новые опциональные поля контракта или изменил `AvatarEngine.version` / версию `lipsync`.

---

## Журнал расширений

- `1.0.0` — Базовая выделенная версия плагина (`contracts/`, `lipsync/`, `renderer/`, `tests/contract.test.ts`).
