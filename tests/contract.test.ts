import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_AVATAR_APPEARANCE,
  cloneAvatarAppearance,
  isDefaultAppearance,
  sanitizeAvatarAppearance,
} from '../contracts/appearance.js';
import {
  DEFAULT_MOTION_PHYSICS,
  SMOOTHNESS_PRESETS,
  mergeMotionPhysics,
  normalizeSmoothness,
  sanitizeMotionPhysics,
} from '../contracts/physics.js';
import { LANGUAGES, REST_POSE, VISEMES, type StrictTimedPoseFrame } from '../contracts/pose.js';
import {
  createStreamingAudioLipSyncSession,
  defaultLipSyncPlugin,
  detectLanguage,
  generateAudioLipSync,
  generatePhonemeLipSync,
  generateTextLipSync,
  generateTextLipSyncWithWordTimings,
  getEngineVersion,
  getSupportedLanguages,
  getSupportedSmoothnessPresets,
  getSupportedVisemes,
} from '../lipsync/index.js';
import { PosePlayer } from '../renderer/player/posePlayer.js';

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function assertValidFrames(frames: StrictTimedPoseFrame[], label: string): void {
  assert.ok(Array.isArray(frames) && frames.length > 0, `${label}: expected non-empty frames array`);
  let prevAtMs = -1;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    assert.ok(Number.isFinite(f.atMs) && f.atMs >= 0, `${label}[${i}]: invalid atMs=${f.atMs}`);
    assert.ok(f.atMs >= prevAtMs, `${label}[${i}]: non-monotonic atMs (${prevAtMs} -> ${f.atMs})`);
    prevAtMs = f.atMs;

    for (const key of ['open', 'jaw', 'wide', 'pucker', 'seal', 'bite', 'power'] as const) {
      const val = f[key];
      assert.ok(
        typeof val === 'number' && Number.isFinite(val),
        `${label}[${i}].${key} must be a finite number, got ${String(val)}`
      );
      const minBound = key === 'wide' ? -1.2 : -0.001;
      assert.ok(
        val >= minBound && val <= 1.65,
        `${label}[${i}].${key} out of safe bounds [${minBound}, 1.65]: ${val}`
      );
    }
    assert.equal(typeof f.key, 'string', `${label}[${i}].key must be string`);
  }
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...walkFiles(full));
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test('plugin isolation: no external relative imports and no node/lipsync imports inside renderer or contracts', () => {
  const files = walkFiles(pluginRoot);
  const importRe = /(?:import|export)\s+(?:[^'"]*from\s+)?['"]([^'"]+)['"]/g;

  for (const file of files) {
    const rel = path.relative(pluginRoot, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    let match: RegExpExecArray | null;
    while ((match = importRe.exec(content)) !== null) {
      const spec = match[1];
      if (spec.startsWith('.')) {
        const resolved = path.resolve(path.dirname(file), spec);
        const inside = resolved === pluginRoot || resolved.startsWith(pluginRoot + path.sep);
        assert.ok(inside, `File ${rel} imports outside avatar-plugin: ${spec}`);
      }
      if (rel.startsWith('renderer/') || rel.startsWith('contracts/')) {
        assert.ok(!spec.startsWith('node:'), `Browser-safe file ${rel} must not import Node builtin: ${spec}`);
        assert.ok(!spec.includes('/lipsync'), `Browser-safe file ${rel} must not import lipsync/: ${spec}`);
      }
    }
  }
});

test('contracts: metadata, languages, visemes, and default lip-sync plugin surface are intact', () => {
  assert.ok(typeof getEngineVersion() === 'string' && getEngineVersion().length > 0);
  const langs = getSupportedLanguages();
  assert.ok(langs.includes('en') && langs.includes('ru') && langs.includes('kk'));
  assert.ok(LANGUAGES.includes('en') && LANGUAGES.includes('ru') && LANGUAGES.includes('kk'));
  assert.ok(getSupportedVisemes().length >= 15);
  assert.ok(VISEMES.includes('A') && VISEMES.includes('M') && VISEMES.includes('_'));
  assert.deepEqual(getSupportedSmoothnessPresets(), SMOOTHNESS_PRESETS);
  assert.equal(detectLanguage('Hello world'), 'en');
  assert.equal(detectLanguage('Привет мир'), 'ru');
  assert.equal(detectLanguage('Сәлем әлем'), 'kk');
  assert.equal(typeof defaultLipSyncPlugin.generateTextLipSync, 'function');
  assert.equal(typeof defaultLipSyncPlugin.createStreamingAudioLipSyncSession, 'function');
});

test('contracts: physics & appearance sanitizers handle defaults, bounds, and unsafe payloads', () => {
  assert.equal(normalizeSmoothness('invalid'), 'natural');
  assert.equal(normalizeSmoothness('cinematic'), 'cinematic');

  const physics = sanitizeMotionPhysics({ intensity: 999, softness: -2, leadMs: 500 });
  assert.equal(physics.intensity, 1.6);
  assert.equal(physics.softness, 0);
  assert.equal(physics.leadMs, 90);

  const merged = mergeMotionPhysics(DEFAULT_MOTION_PHYSICS, { softness: 0.7 }, 'crisp');
  assert.equal(merged.softness, 0.7);
  assert.equal(merged.smoothness, 'crisp');

  const baseApp = sanitizeAvatarAppearance(null);
  assert.equal(isDefaultAppearance(baseApp), true);
  assert.equal(baseApp.schemaVersion, 1);

  const badApp = sanitizeAvatarAppearance({
    archetype: { preset: 'feminine', blend: 5 },
    surface: {
      tint: 'javascript:alert(1)',
      textureDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    },
  });
  assert.equal(badApp.archetype.preset, 'feminine');
  assert.equal(badApp.archetype.blend, 1);
  assert.equal(badApp.surface.tint, null);
  assert.equal(badApp.surface.textureDataUrl, null);

  const cloned = cloneAvatarAppearance(badApp);
  assert.deepEqual(cloned, badApp);
});

test('lipsync: text, word timings, and phoneme synthesis satisfy frame contract & bilabial closure', () => {
  const textOut = generateTextLipSync({
    text: 'Mama, papa, baby.',
    lang: 'en',
    fps: 60,
    smoothness: 'natural',
  });
  assert.ok(textOut.durationMs > 300);
  assertValidFrames(textOut.frames!, 'textOut');
  const closed = textOut.frames!.filter((f) => f.seal > 0.72 && f.open < 0.08);
  assert.ok(closed.length >= 2, `expected bilabial closure on M/B/P, got ${closed.length}`);

  const wordsOut = generateTextLipSyncWithWordTimings({
    text: 'Привет мир сегодня',
    lang: 'ru',
    fps: 60,
  });
  assertValidFrames(wordsOut.frames!, 'wordsOut');
  assert.equal(wordsOut.wordTimingsMs.length, 3);

  const phOut = generatePhonemeLipSync(
    [
      { atMs: 0, durationMs: 100, ipa: 'm' },
      { atMs: 100, durationMs: 200, ipa: 'a' },
    ],
    50
  );
  assert.equal(phOut.durationMs, 300);
  assertValidFrames(phOut.frames, 'phonemeOut');
});

test('lipsync: audio batch and streaming PCM sessions produce smooth monotonic frames and clean reset', () => {
  const sr = 16000;
  const totalSamples = Math.round(sr * 0.5);
  const pcm = Buffer.alloc(totalSamples * 2);
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sr;
    const env = t >= 0.05 && t <= 0.35 ? Math.min(1, (t - 0.05) / 0.03, (0.35 - t) / 0.04) : 0;
    const s = env * (0.45 * Math.sin(2 * Math.PI * 620 * t) + 0.25 * Math.sin(2 * Math.PI * 1240 * t));
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), i * 2);
  }

  const batch = generateAudioLipSync({
    audioBase64: pcm.toString('base64'),
    isWav: false,
    sampleRate: sr,
    format: 's16le',
    fps: 45,
    smoothness: 'natural',
  });
  assertValidFrames(batch.frames, 'audioBatch');

  const session = createStreamingAudioLipSyncSession({
    sampleRate: sr,
    format: 's16le',
    fps: 45,
    smoothness: 'natural',
  });
  const chunkBytes = Math.round(sr * 0.06) * 2;
  const streamed: StrictTimedPoseFrame[] = [];
  for (let off = 0; off < pcm.byteLength; off += chunkBytes) {
    const res = session.pushChunk(pcm.subarray(off, Math.min(pcm.byteLength, off + chunkBytes)));
    streamed.push(...res.frames);
  }
  streamed.push(...session.end().frames);
  assertValidFrames(streamed, 'audioStreaming');

  session.reset();
  assert.equal(session.totalDurationMs, 0);
  const afterReset = session.pushChunk(pcm.subarray(0, chunkBytes * 2));
  assert.ok(afterReset.frames.length > 0 && afterReset.frames[0].atMs === 0);
});

test('renderer player: PosePlayer interpolates frames cleanly and delegates speakText to injected transport', async () => {
  let now = 1000;
  let transportCalled = false;
  const player = new PosePlayer({
    clock: () => now,
    bufferMs: 0,
    transport: {
      async synthesizeText(req) {
        transportCalled = true;
        assert.equal(req.text, 'Hello');
        return {
          durationMs: 200,
          frames: [
            { atMs: 0, open: 0, jaw: 0, wide: 0, pucker: 0, seal: 1, bite: 0, key: 'M', power: 0.2 },
            { atMs: 200, open: 1, jaw: 0.8, wide: 0.4, pucker: 0, seal: 0, bite: 0, key: 'A', power: 0.8 },
          ],
        };
      },
    },
  });

  const res = await player.speakText('Hello');
  assert.equal(transportCalled, true);
  assert.equal(res.durationMs, 200);
  assert.equal(res.framesCount, 2);

  const mid = player.sample(100);
  assert.ok(Math.abs(mid.open - 0.5) < 0.01);
  assert.ok(Math.abs(mid.jaw - 0.4) < 0.01);
  assert.ok(Math.abs(mid.seal - 0.5) < 0.01);

  const after = player.sample(500);
  assert.equal(after.open, REST_POSE.open);
  assert.equal(after.source, 'idle');

  player.destroy();
  assert.equal(DEFAULT_AVATAR_APPEARANCE.schemaVersion, 1);
});
