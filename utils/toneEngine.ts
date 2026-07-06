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

// ─── Shared PCM generator ────────────────────────────────────────────────────

function generatePCMSamples(
  frequencyHz: number,
  durationMs: number,
  velocity: number,
  sampleRate = 22050
): Float32Array<ArrayBuffer> {
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const samples = new Float32Array(new ArrayBuffer(numSamples * 4));
  const amplitude = Math.min(velocity, 1.0);
  // Legato: 30ms attack, no release — next note's attack covers the transition
  const attackSamples = Math.min(numSamples * 0.15, Math.floor(sampleRate * 0.03));

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let env = 1.0;
    if (i < attackSamples) {
      env = i / attackSamples;
    }
    // No release envelope — sustain at full amplitude until end

    // Bowl-like timbre with harmonics
    samples[i] =
      (Math.sin(2 * Math.PI * frequencyHz * t) * 0.6 +
        Math.sin(2 * Math.PI * frequencyHz * 2.756 * t) * 0.25 +
        Math.sin(2 * Math.PI * frequencyHz * 5.404 * t) * 0.1 +
        Math.sin(2 * Math.PI * frequencyHz * 8.933 * t) * 0.05) *
      env *
      amplitude;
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

// Play a sequence of prepared notes sequentially
export function playMelodySequence(
  notes: PreparedNote[],
  onNoteIndex: (index: number) => void,
  onComplete: () => void
): PlaybackController {
  console.log('[ToneEngine] Starting melody playback', { noteCount: notes.length });

  let stopped = false;
  const timeouts: ReturnType<typeof setTimeout>[] = [];

  if (Platform.OS === 'web') {
    const ctx = getAudioContext();
    const sources: AudioBufferSourceNode[] = [];
    let cumulativeMs = 0;
    const LEGATO_OVERLAP_MS = 80;

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      if (note.platform !== 'web') continue;
      // Legato: start 80ms before previous note ends (clamp first note to 0)
      const startMs = Math.max(0, cumulativeMs - (i === 0 ? 0 : LEGATO_OVERLAP_MS));
      cumulativeMs += note.duration_ms;
      const capturedBuffer = note.audioBuffer;

      const t = setTimeout(() => {
        if (stopped) return;
        console.log('[ToneEngine] Playing note (web)', { index: i, startMs, duration_ms: note.duration_ms });
        onNoteIndex(i);
        const source = ctx.createBufferSource();
        source.buffer = capturedBuffer;
        // Legato attack: gain ramp from 0 → 1 over 30ms via GainNode
        const gainNode = ctx.createGain();
        const now = ctx.currentTime;
        gainNode.gain.setValueAtTime(0, now);
        gainNode.gain.linearRampToValueAtTime(1.0, now + 0.03);
        source.connect(gainNode);
        gainNode.connect(ctx.destination);
        source.start();
        sources.push(source);
      }, startMs);
      timeouts.push(t);
    }

    const completionTimeout = setTimeout(() => {
      if (!stopped) {
        console.log('[ToneEngine] Melody playback complete (web)');
        onComplete();
      }
    }, cumulativeMs + 200);
    timeouts.push(completionTimeout);

    return {
      stop: () => {
        console.log('[ToneEngine] Stopping melody playback (web)');
        stopped = true;
        timeouts.forEach(clearTimeout);
        sources.forEach((s) => {
          try {
            s.stop();
          } catch {
            // ignore
          }
        });
      },
    };
  } else {
    // Native path — dynamic import players
    const players: { remove: () => void }[] = [];
    let cumulativeMs = 0;
    const LEGATO_OVERLAP_MS = 80;

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      if (note.platform !== 'native') continue;
      // Legato: start 80ms before previous note ends (clamp first note to 0)
      const startMs = Math.max(0, cumulativeMs - (i === 0 ? 0 : LEGATO_OVERLAP_MS));
      cumulativeMs += note.duration_ms;
      const capturedUri = note.fileUri;

      const t = setTimeout(async () => {
        if (stopped) return;
        console.log('[ToneEngine] Playing note (native)', { index: i, startMs, fileUri: capturedUri, duration_ms: note.duration_ms });
        onNoteIndex(i);
        try {
          const { createAudioPlayer } = await import('expo-audio');
          const player = createAudioPlayer({ uri: capturedUri });
          players.push(player);
          player.play();
        } catch (err) {
          console.warn('[ToneEngine] Error playing note', { index: i, err });
        }
      }, startMs);
      timeouts.push(t);
    }

    const completionTimeout = setTimeout(() => {
      if (!stopped) {
        console.log('[ToneEngine] Melody playback complete (native)');
        onComplete();
      }
    }, cumulativeMs + 200);
    timeouts.push(completionTimeout);

    return {
      stop: () => {
        console.log('[ToneEngine] Stopping melody playback (native)');
        stopped = true;
        timeouts.forEach(clearTimeout);
        players.forEach((p) => {
          try {
            p.remove();
          } catch {
            // ignore
          }
        });
      },
    };
  }
}
