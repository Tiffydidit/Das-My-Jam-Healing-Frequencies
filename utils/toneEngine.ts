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

// ─── Shared PCM generator — Tibetan singing bowl synthesis ───────────────────
// Still used by the native path (WAV file generation).

export function generatePCMSamples(
  frequencyHz: number,
  durationMs: number,
  velocity: number,
  sampleRate = 22050
): Float32Array<ArrayBuffer> {
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const samples = new Float32Array(new ArrayBuffer(numSamples * 4));
  const amplitude = Math.min(velocity, 1.0);

  // Singing bowl inharmonic partials
  const harmonics: [number, number][] = [
    [1.0,   0.60],
    [2.756, 0.22],
    [5.404, 0.10],
    [8.933, 0.05],
    [14.27, 0.03],
  ];

  // Vibrato — gentle bowl resonance shimmer, starts immediately
  const vibratoDepth = 0.003;
  const vibratoRate = 5.5; // Hz

  // Tremolo — slow amplitude swell like a struck bowl ringing
  const tremoloDepth = 0.04;
  const tremoloRate = 4.2; // Hz

  // Envelope: 30ms sharp attack
  const attackSamples = Math.floor(sampleRate * 0.030);
  // 5-second cosine release over last 80% of note
  const releaseSamples = Math.min(Math.floor(sampleRate * 5.0), Math.floor(numSamples * 0.8));
  const releaseStart = numSamples - releaseSamples;

  // Per-harmonic phase accumulators
  const phases = new Float32Array(harmonics.length);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;

    // Attack envelope: 30ms linear ramp
    let env = 1.0;
    if (i < attackSamples) {
      env = i / attackSamples;
    }

    // Release envelope: 5s cosine fade-out at end
    if (i >= releaseStart) {
      const releaseProgress = (i - releaseStart) / releaseSamples;
      env *= 0.5 * (1 + Math.cos(Math.PI * releaseProgress));
    }

    // Tremolo — slow amplitude swell
    const tremolo = 1 - tremoloDepth * 0.5 + tremoloDepth * 0.5 * Math.sin(2 * Math.PI * tremoloRate * t);
    env *= tremolo;

    // Analog warmth noise floor
    const noise = (Math.random() * 2 - 1) * 0.008;

    // Vibrato — constant from the start
    const vibratoMod = 1 + vibratoDepth * Math.sin(2 * Math.PI * vibratoRate * t);

    // Accumulate inharmonic partials with vibrato
    let sample = noise;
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

// ─── Web Audio API context ────────────────────────────────────────────────────

let _audioCtx: AudioContext | null = null;

// Session counter — incremented on each playMelodySequence call to invalidate
// stale intervals/timeouts from prior sessions.
let _sessionId = 0;

export function getAudioContext(): AudioContext {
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

export function pcmToWavBase64(samples: Float32Array, sampleRate: number): string {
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
  | { platform: 'web'; note: MelodyNote; baseFrequencyHz: number; duration_ms: number; velocity: number }
  | { platform: 'native'; fileUri: string; duration_ms: number; velocity: number };

// Prepare all notes for playback (platform-aware).
// Web: instant pass-through — no PCM generation, synthesis happens in real-time.
// Native: generates WAV files to disk.
export async function prepareMelodyNotes(
  notes: MelodyNote[],
  baseFrequencyHz: number
): Promise<PreparedNote[]> {
  console.log('[ToneEngine] prepareMelodyNotes called', { noteCount: notes.length, baseFrequencyHz });

  if (Platform.OS === 'web') {
    // No PCM generation — synthesis happens in real-time during playback via
    // OscillatorNode graph. This is O(1) memory and zero blocking time.
    const prepared: PreparedNote[] = notes.map(note => ({
      platform: 'web' as const,
      note,
      baseFrequencyHz,
      duration_ms: note.duration_ms,
      velocity: note.velocity,
    }));
    console.log('[ToneEngine] prepareMelodyNotes complete (web, no-op pass-through)', { count: prepared.length });
    return prepared;
  } else {
    const sampleRate = 44100; // native hardware expects 44100 Hz minimum for clean playback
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
    console.log('[ToneEngine] prepareMelodyNotes complete (native)', { count: prepared.length });
    return prepared;
  }
}

// Cleanup temp WAV files (native only)
export async function cleanupNoteFiles(notes: PreparedNote[]): Promise<void> {
  if (Platform.OS === 'web') return; // no files on web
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

// ─── Legato crossfade: 4800ms fixed window (bowl notes melt into each other) ─
const CROSSFADE_MS = 4800;
const CROSSFADE_SEC = CROSSFADE_MS / 1000;

// Singing bowl inharmonic partials: [frequency multiplier, amplitude weight]
const PARTIALS: [number, number][] = [
  [1.0,   0.60],
  [2.756, 0.22],
  [5.404, 0.10],
  [8.933, 0.05],
  [14.27, 0.03],
];

// Play a sequence of prepared notes with singing bowl legato crossfade
export function playMelodySequence(
  notes: PreparedNote[],
  onNoteIndex: (index: number) => void,
  onComplete: () => void
): PlaybackController {
  console.log('[ToneEngine] playMelodySequence called', { noteCount: notes.length });

  let stopped = false;

  if (Platform.OS === 'web') {
    // ── Web path: real-time OscillatorNode graph synthesis ──────────────────
    // No AudioBuffers — each note is synthesised directly in the Web Audio graph
    // scheduled at ctx.currentTime. Zero pre-baking, zero extra memory.
    const ctx = getAudioContext();
    const oscillators: OscillatorNode[] = [];
    const trackingIntervalRef: { current: ReturnType<typeof setInterval> | null } = { current: null };
    const completionTimerRef: { current: ReturnType<typeof setTimeout> | null } = { current: null };

    const sessionId = ++_sessionId;

    (async () => {
      await ctx.resume(); // MUST await so ctx.currentTime is live before scheduling
      if (stopped) return;

      const schedule: { startTimeSec: number; index: number; fired: boolean }[] = [];

      let scheduledOffsetSec = 0;
      const baseTime = ctx.currentTime + 0.1;

      for (let i = 0; i < notes.length; i++) {
        const note = notes[i];
        if (note.platform !== 'web') continue;

        const freq = semitoneToFrequency(note.baseFrequencyHz, note.note.semitone_offset);
        const durationSec = note.duration_ms / 1000;
        const velocity = Math.min(note.velocity, 1.0);
        const startTime = baseTime + scheduledOffsetSec;
        const endTime = startTime + durationSec;

        // Envelope timings: 30ms sharp attack, 5s cosine release tail
        const attackDur = 0.030; // 30ms linear ramp
        const releaseStart = endTime - Math.min(5.0, durationSec * 0.8);

        // ── Master gain node (envelope) ──────────────────────────────────────
        const masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(0, startTime);
        masterGain.gain.linearRampToValueAtTime(velocity, startTime + attackDur);
        masterGain.gain.setValueAtTime(velocity, releaseStart);
        masterGain.gain.linearRampToValueAtTime(0, endTime);
        masterGain.connect(ctx.destination);

        // ── Tremolo LFO (4.2 Hz, depth 0.04) ────────────────────────────────
        const tremoloLFO = ctx.createOscillator();
        tremoloLFO.type = 'sine';
        tremoloLFO.frequency.value = 4.2;
        const tremoloGain = ctx.createGain();
        tremoloGain.gain.value = 0.04;
        tremoloLFO.connect(tremoloGain);
        tremoloGain.connect(masterGain.gain); // modulate master gain amplitude
        tremoloLFO.start(startTime);
        tremoloLFO.stop(endTime + 0.1);
        oscillators.push(tremoloLFO);

        // ── White noise floor (analog warmth) ────────────────────────────────
        const noiseSamples = Math.ceil(ctx.sampleRate * durationSec) + 1024;
        const noiseBuffer = ctx.createBuffer(1, noiseSamples, ctx.sampleRate);
        const noiseData = noiseBuffer.getChannelData(0);
        for (let s = 0; s < noiseSamples; s++) {
          noiseData[s] = (Math.random() * 2 - 1) * 0.008;
        }
        const noiseSource = ctx.createBufferSource();
        noiseSource.buffer = noiseBuffer;
        noiseSource.loop = true;
        const noiseGain = ctx.createGain();
        noiseGain.gain.value = 1.0; // amplitude already baked into buffer values
        noiseSource.connect(noiseGain);
        noiseGain.connect(masterGain);
        noiseSource.start(startTime);
        noiseSource.stop(endTime + 0.1);

        // ── One oscillator per inharmonic partial ────────────────────────────
        for (const [mult, weight] of PARTIALS) {
          const partialFreq = freq * mult;

          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.value = partialFreq;

          // Vibrato LFO per partial (5.5 Hz, depth = partialFreq * 0.003), starts immediately
          const vibratoLFO = ctx.createOscillator();
          vibratoLFO.type = 'sine';
          vibratoLFO.frequency.value = 5.5;
          const vibratoGain = ctx.createGain();
          vibratoGain.gain.value = partialFreq * 0.003;
          vibratoLFO.connect(vibratoGain);
          vibratoGain.connect(osc.frequency); // modulate oscillator pitch

          const partialGain = ctx.createGain();
          partialGain.gain.value = weight;
          osc.connect(partialGain);
          partialGain.connect(masterGain);

          osc.start(startTime);
          osc.stop(endTime + 0.1);
          vibratoLFO.start(startTime);
          vibratoLFO.stop(endTime + 0.1);

          oscillators.push(osc, vibratoLFO);
        }

        schedule.push({ startTimeSec: startTime, index: i, fired: false });

        console.log('[ToneEngine] Scheduled note (web oscillator)', {
          index: i,
          freq: freq.toFixed(2),
          startTime: startTime.toFixed(3),
          durationSec: durationSec.toFixed(3),
          releaseStart: releaseStart.toFixed(3),
        });

        // Advance with 4800ms crossfade overlap
        const advance = durationSec > CROSSFADE_SEC ? durationSec - CROSSFADE_SEC : durationSec * 0.2;
        scheduledOffsetSec += advance;
      }

      // Total wall-clock duration: last note's startTime + its full duration
      const lastEntry = schedule[schedule.length - 1];
      const lastNote = notes[lastEntry ? lastEntry.index : 0];
      const totalWallMs = lastEntry
        ? (lastEntry.startTimeSec - ctx.currentTime + (lastNote.duration_ms / 1000)) * 1000 + 300
        : 300;

      // onNoteIndex tracking via 100ms interval against ctx.currentTime
      trackingIntervalRef.current = setInterval(() => {
        if (stopped || _sessionId !== sessionId) {
          if (trackingIntervalRef.current) clearInterval(trackingIntervalRef.current);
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
      completionTimerRef.current = setTimeout(() => {
        if (!stopped && _sessionId === sessionId) {
          if (trackingIntervalRef.current) clearInterval(trackingIntervalRef.current);
          console.log('[ToneEngine] Melody playback complete (web)');
          onComplete();
        }
      }, totalWallMs);
    })();

    return {
      stop: () => {
        console.log('[ToneEngine] Stopping melody playback (web)');
        stopped = true;
        if (trackingIntervalRef.current) clearInterval(trackingIntervalRef.current);
        if (completionTimerRef.current) clearTimeout(completionTimerRef.current);
        oscillators.forEach((osc) => {
          try { osc.stop(); } catch { /* already stopped */ }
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
        : capturedDurationMs * 0.2;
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
