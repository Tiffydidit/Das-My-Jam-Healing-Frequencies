import { Platform } from 'react-native';

export interface MelodyNote {
  semitone_offset: number;
  duration_ms: number;
  velocity: number;
}

// Convert semitone offset to actual frequency
export function semitoneToFrequency(baseHz: number, semitoneOffset: number): number {
  return baseHz * Math.pow(2, semitoneOffset / 12);
}

// ─── Shared PCM generator — violin/bowed-string synthesis ────────────────────

function generatePCMSamples(
  frequencyHz: number,
  durationMs: number,
  velocity: number,
  sampleRate = 22050
): Float32Array<ArrayBuffer> {
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const samples = new Float32Array(new ArrayBuffer(numSamples * 4));
  const amplitude = Math.min(velocity, 1.0);

  // Violin: 80ms bow-attack, 120ms release
  const attackSamples = Math.min(Math.floor(sampleRate * 0.08), Math.floor(numSamples * 0.45));
  const releaseSamples = Math.min(Math.floor(sampleRate * 0.12), Math.floor(numSamples * 0.45));
  const releaseStart = numSamples - releaseSamples;

  // Vibrato — delayed onset: no vibrato in first 150ms, ramp up over 200ms
  const vibratoDepth = 0.006;
  const vibratoRate = 5.2; // Hz
  const vibratoOnset = 0.15; // seconds before vibrato starts
  const vibratoRamp = 0.20;  // seconds to ramp to full depth

  // Tremolo — subtle bow pressure variation
  const tremoloDepth = 0.02;
  const tremoloRate = 3.8; // Hz

  // Violin harmonics: sawtooth-like bowed-string series
  const harmonics: [number, number][] = [
    [1.0, 0.55], // fundamental — strong
    [2.0, 0.20], // octave
    [3.0, 0.10], // fifth above octave
    [4.0, 0.07], // two octaves
    [5.0, 0.05], // major third above two octaves
    [6.0, 0.03], // — weights sum to 1.0
  ];

  // Per-harmonic phase accumulators
  const phases = new Float32Array(harmonics.length);

  // Bow noise: filtered noise burst at onset (first 60ms)
  const bowNoiseSamples = Math.floor(sampleRate * 0.06);

  // Pink noise state
  let prevNoise = 0;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;

    // Attack envelope: 80ms cosine fade-in
    let env = 1.0;
    if (i < attackSamples) {
      env = 0.5 * (1 - Math.cos(Math.PI * i / attackSamples));
    }

    // Release envelope: 120ms cosine fade-out at end
    if (i >= releaseStart) {
      const releaseProgress = (i - releaseStart) / releaseSamples;
      env *= 0.5 * (1 + Math.cos(Math.PI * releaseProgress));
    }

    // Swell: slight bow pressure increase — peaks at 110% at 30% through note
    // Only apply outside attack/release regions
    if (i >= attackSamples && i < releaseStart) {
      const swellPoint = numSamples * 0.30;
      const swellAmp = i < swellPoint
        ? 1.0 + 0.10 * (i / swellPoint)
        : 1.10 - 0.10 * ((i - swellPoint) / (numSamples - swellPoint));
      env *= swellAmp;
    }

    // Tremolo — subtle bow pressure variation
    const tremolo = 1 - tremoloDepth * 0.5 + tremoloDepth * 0.5 * Math.sin(2 * Math.PI * tremoloRate * t);
    env *= tremolo;

    // Pink noise floor (low-pass approximation: average with previous sample)
    const rawNoise = (Math.random() * 2 - 1) * 0.004;
    const noise = (rawNoise + prevNoise) * 0.5;
    prevNoise = rawNoise;

    // Bow noise burst at onset (first 60ms) — simulates bow hair catching string
    const bowNoise = i < bowNoiseSamples
      ? (Math.random() * 2 - 1) * 0.015 * env
      : 0;

    // Vibrato with delayed onset
    const vibratoPhase = Math.max(0, t - vibratoOnset);
    const vibratoEnv = Math.min(1.0, vibratoPhase / vibratoRamp);
    const vibratoMod = 1 + vibratoDepth * vibratoEnv * Math.sin(2 * Math.PI * vibratoRate * t);

    // Accumulate harmonics with vibrato
    let sample = noise + bowNoise;
    for (let h = 0; h < harmonics.length; h++) {
      const [mult, weight] = harmonics[h];
      const freq = frequencyHz * mult;
      const phaseIncrement = (2 * Math.PI * freq / sampleRate) * vibratoMod;
      phases[h] += phaseIncrement;
      sample += Math.sin(phases[h]) * weight;
    }

    samples[i] = sample * env * amplitude;
  }
  return samples;
}

// ─── Web Audio API path ───────────────────────────────────────────────────────

let _audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext {
  if (!_audioCtx) {
    const Ctor =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    _audioCtx = new Ctor();
  }
  return _audioCtx;
}

// ─── Native path helpers ──────────────────────────────────────────────────────

async function getNativeModules() {
  const [FileSystem, { createAudioPlayer }] = await Promise.all([
    import('expo-file-system/legacy'),
    import('expo-audio'),
  ]);
  return { FileSystem, createAudioPlayer };
}

function pcmToWavBase64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    view.setInt16(
      44 + i * 2,
      Math.max(-32767, Math.min(32767, Math.round(samples[i] * 32767))),
      true
    );
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

// ─── PreparedNote discriminated union ────────────────────────────────────────

export type PreparedNote =
  | { platform: 'web'; audioBuffer: AudioBuffer; duration_ms: number; velocity: number }
  | { platform: 'native'; fileUri: string; duration_ms: number; velocity: number };

// Pre-generate all note audio for a melody (platform-aware)
export async function prepareMelodyNotes(
  notes: MelodyNote[],
  baseFrequencyHz: number
): Promise<PreparedNote[]> {
  console.log('[ToneEngine] Preparing melody notes', { noteCount: notes.length, baseFrequencyHz });
  const sampleRate = 22050;

  if (Platform.OS === 'web') {
    const ctx = getAudioContext();
    const prepared: PreparedNote[] = notes.map((note) => {
      const freq = semitoneToFrequency(baseFrequencyHz, note.semitone_offset);
      const samples = generatePCMSamples(freq, note.duration_ms, note.velocity, sampleRate);
      const audioBuffer = ctx.createBuffer(1, samples.length, sampleRate);
      audioBuffer.copyToChannel(samples, 0);
      return {
        platform: 'web' as const,
        audioBuffer,
        duration_ms: note.duration_ms,
        velocity: note.velocity,
      };
    });
    console.log('[ToneEngine] All notes prepared (web)', { count: prepared.length });
    return prepared;
  } else {
    const { FileSystem } = await getNativeModules();
    const prepared: PreparedNote[] = [];
    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const freq = semitoneToFrequency(baseFrequencyHz, note.semitone_offset);
      const samples = generatePCMSamples(freq, note.duration_ms, note.velocity, sampleRate);
      const base64 = pcmToWavBase64(samples, sampleRate);
      const cacheDir = FileSystem.cacheDirectory;
      if (!cacheDir) throw new Error('No cache directory available');
      const filePath = `${cacheDir}note_${i}_${Date.now()}.wav`;
      await FileSystem.writeAsStringAsync(filePath, base64, {
        encoding: FileSystem.EncodingType.Base64,
      });
      prepared.push({
        platform: 'native' as const,
        fileUri: filePath,
        duration_ms: note.duration_ms,
        velocity: note.velocity,
      });
    }
    console.log('[ToneEngine] All notes prepared (native)', { count: prepared.length });
    return prepared;
  }
}

// Cleanup temp WAV files (native only)
export async function cleanupNoteFiles(notes: PreparedNote[]): Promise<void> {
  if (Platform.OS === 'web') return;
  const { FileSystem } = await getNativeModules();
  for (const note of notes) {
    if (note.platform === 'native') {
      try {
        await FileSystem.deleteAsync(note.fileUri, { idempotent: true });
      } catch {
        // ignore cleanup errors
      }
    }
  }
}

export interface PlaybackController {
  stop: () => void;
}

// ─── Legato crossfade: 120ms fixed window ────────────────────────────────────
// Each note plays its full duration. The next note starts CROSSFADE_SEC before
// the current note ends — at any moment only 2 notes overlap (clean, no pile-up).
const CROSSFADE_SEC = 0.12;
const CROSSFADE_MS = 120;

// Play a sequence of prepared notes with violin legato crossfade
export function playMelodySequence(
  notes: PreparedNote[],
  onNoteIndex: (index: number) => void,
  onComplete: () => void
): PlaybackController {
  console.log('[ToneEngine] Starting melody playback', { noteCount: notes.length });

  let stopped = false;

  if (Platform.OS === 'web') {
    // ── Web path: precision scheduling via ctx.currentTime ──────────────────
    const ctx = getAudioContext();

    // CRITICAL: resume suspended AudioContext (happens after no user gesture)
    if (ctx.state === 'suspended') {
      console.log('[ToneEngine] Resuming suspended AudioContext');
      ctx.resume();
    }

    const sources: AudioBufferSourceNode[] = [];

    // Build schedule: { startTimeSec, index } for onNoteIndex tracking
    const schedule: { startTimeSec: number; index: number; fired: boolean }[] = [];

    let scheduledOffsetSec = 0;
    const baseTime = ctx.currentTime + 0.05; // small lead-in to avoid scheduling in the past

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      if (note.platform !== 'web') continue;

      const startTimeSec = baseTime + scheduledOffsetSec;
      const durationSec = note.duration_ms / 1000;
      const velocity = Math.min(note.velocity, 1.0);

      // Schedule audio with sample-accurate Web Audio API timing
      const source = ctx.createBufferSource();
      source.buffer = note.audioBuffer;

      const gainNode = ctx.createGain();
      // 80ms attack
      gainNode.gain.setValueAtTime(0, startTimeSec);
      gainNode.gain.linearRampToValueAtTime(velocity, startTimeSec + 0.08);
      // hold through body
      gainNode.gain.setValueAtTime(velocity, startTimeSec + durationSec - 0.12);
      // 120ms release
      gainNode.gain.linearRampToValueAtTime(0, startTimeSec + durationSec);

      source.connect(gainNode);
      gainNode.connect(ctx.destination);

      // tiny tail so the gain ramp completes cleanly
      source.start(startTimeSec);
      source.stop(startTimeSec + durationSec + 0.05);
      sources.push(source);

      schedule.push({ startTimeSec, index: i, fired: false });

      console.log('[ToneEngine] Scheduled note (web)', {
        index: i,
        startTimeSec: startTimeSec.toFixed(3),
        durationSec: durationSec.toFixed(3),
      });

      // Advance: full duration minus crossfade window (clamp for short notes)
      const advance = durationSec > CROSSFADE_SEC
        ? durationSec - CROSSFADE_SEC
        : durationSec * 0.5;
      scheduledOffsetSec += advance;
    }

    // Total wall-clock duration: last note's startTime + its full duration
    const lastEntry = schedule[schedule.length - 1];
    const lastNote = notes[lastEntry ? lastEntry.index : 0];
    const totalWallMs = lastEntry
      ? (lastEntry.startTimeSec - ctx.currentTime + (lastNote.duration_ms / 1000)) * 1000 + 300
      : 300;

    // onNoteIndex tracking via 100ms interval against ctx.currentTime
    const trackingInterval = setInterval(() => {
      if (stopped) {
        clearInterval(trackingInterval);
        return;
      }
      const now = ctx.currentTime;
      for (const entry of schedule) {
        if (!entry.fired && now >= entry.startTimeSec) {
          entry.fired = true;
          console.log('[ToneEngine] Note index callback (web)', { index: entry.index, ctxTime: now.toFixed(3) });
          onNoteIndex(entry.index);
        }
      }
    }, 100);

    // Completion callback based on total wall-clock duration
    const completionTimer = setTimeout(() => {
      if (!stopped) {
        clearInterval(trackingInterval);
        console.log('[ToneEngine] Melody playback complete (web)');
        onComplete();
      }
    }, totalWallMs);

    return {
      stop: () => {
        console.log('[ToneEngine] Stopping melody playback (web)');
        stopped = true;
        clearInterval(trackingInterval);
        clearTimeout(completionTimer);
        sources.forEach((s) => {
          try { s.stop(); } catch { /* already stopped */ }
        });
      },
    };

  } else {
    // ── Native path: setTimeout scheduling (expo-audio) ─────────────────────
    const timeouts: ReturnType<typeof setTimeout>[] = [];
    const players: { remove: () => void }[] = [];
    let scheduledOffsetMs = 0;

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      if (note.platform !== 'native') continue;

      const startMs = scheduledOffsetMs;
      const capturedUri = note.fileUri;
      const capturedDurationMs = note.duration_ms;

      const t = setTimeout(async () => {
        if (stopped) return;
        console.log('[ToneEngine] Playing note (native)', { index: i, startMs, fileUri: capturedUri, duration_ms: capturedDurationMs });
        onNoteIndex(i);
        try {
          const { createAudioPlayer } = await import('expo-audio');
          const player = createAudioPlayer({ uri: capturedUri });
          players.push(player);
          player.play();
        } catch (err) {
          console.warn('[ToneEngine] Error playing note (native)', { index: i, err });
        }
      }, startMs);
      timeouts.push(t);

      // Advance: full duration minus crossfade window (clamp for short notes)
      const advance = capturedDurationMs > CROSSFADE_MS
        ? capturedDurationMs - CROSSFADE_MS
        : capturedDurationMs * 0.5;
      scheduledOffsetMs += advance;
    }

    // Completion: last note's start + its full duration + small buffer
    const lastNote = notes[notes.length - 1];
    const totalMs = scheduledOffsetMs + (lastNote ? lastNote.duration_ms : 0) + 300;

    const completionTimeout = setTimeout(() => {
      if (!stopped) {
        console.log('[ToneEngine] Melody playback complete (native)');
        onComplete();
      }
    }, totalMs);
    timeouts.push(completionTimeout);

    return {
      stop: () => {
        console.log('[ToneEngine] Stopping melody playback (native)');
        stopped = true;
        timeouts.forEach(clearTimeout);
        players.forEach((p) => {
          try { p.remove(); } catch { /* ignore */ }
        });
      },
    };
  }
}
