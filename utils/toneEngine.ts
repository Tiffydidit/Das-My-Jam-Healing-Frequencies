import { createAudioPlayer, AudioPlayer } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';

export interface MelodyNote {
  semitone_offset: number;
  duration_ms: number;
  velocity: number;
}

// Convert semitone offset to actual frequency
export function semitoneToFrequency(baseHz: number, semitoneOffset: number): number {
  return baseHz * Math.pow(2, semitoneOffset / 12);
}

// Generate a sine wave WAV as base64 data URI with bowl-like harmonics
function generateSineWaveWAV(
  frequencyHz: number,
  durationMs: number,
  velocity: number,
  sampleRate = 22050
): string {
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // WAV header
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

  const amplitude = Math.min(velocity, 1.0) * 28000;
  const attackSamples = Math.min(numSamples * 0.1, sampleRate * 0.02);
  const releaseSamples = Math.min(numSamples * 0.25, sampleRate * 0.08);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;

    let env = 1.0;
    if (i < attackSamples) {
      env = i / attackSamples;
    } else if (i > numSamples - releaseSamples) {
      env = (numSamples - i) / releaseSamples;
    }

    // Bowl-like timbre with harmonics
    const sample =
      (Math.sin(2 * Math.PI * frequencyHz * t) * 0.6 +
        Math.sin(2 * Math.PI * frequencyHz * 2.756 * t) * 0.25 +
        Math.sin(2 * Math.PI * frequencyHz * 5.404 * t) * 0.1 +
        Math.sin(2 * Math.PI * frequencyHz * 8.933 * t) * 0.05) *
      env *
      amplitude;

    view.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(sample))), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

// Write WAV to a temp file and return the file URI
async function writeWavToFile(base64Data: string, index: number): Promise<string> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) throw new Error('No cache directory available');
  const filePath = `${cacheDir}note_${index}_${Date.now()}.wav`;
  await FileSystem.writeAsStringAsync(filePath, base64Data, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return filePath;
}

export interface PreparedNote {
  fileUri: string;
  duration_ms: number;
  velocity: number;
}

// Pre-generate all note WAV files for a melody
export async function prepareMelodyNotes(
  notes: MelodyNote[],
  baseFrequencyHz: number
): Promise<PreparedNote[]> {
  console.log('[ToneEngine] Preparing melody notes', {
    noteCount: notes.length,
    baseFrequencyHz,
  });

  const prepared: PreparedNote[] = [];
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    const freq = semitoneToFrequency(baseFrequencyHz, note.semitone_offset);
    const base64 = generateSineWaveWAV(freq, note.duration_ms, note.velocity);
    const fileUri = await writeWavToFile(base64, i);
    prepared.push({ fileUri, duration_ms: note.duration_ms, velocity: note.velocity });
  }

  console.log('[ToneEngine] All notes prepared', { count: prepared.length });
  return prepared;
}

// Cleanup temp WAV files
export async function cleanupNoteFiles(notes: PreparedNote[]): Promise<void> {
  for (const note of notes) {
    try {
      await FileSystem.deleteAsync(note.fileUri, { idempotent: true });
    } catch {
      // ignore cleanup errors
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
  const players: AudioPlayer[] = [];

  let cumulativeMs = 0;

  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    const startMs = cumulativeMs;
    cumulativeMs += note.duration_ms;

    const t = setTimeout(() => {
      if (stopped) return;
      console.log('[ToneEngine] Playing note', { index: i, fileUri: note.fileUri, duration_ms: note.duration_ms });
      onNoteIndex(i);
      try {
        const player = createAudioPlayer({ uri: note.fileUri });
        players.push(player);
        player.play();
      } catch (err) {
        console.warn('[ToneEngine] Error playing note', { index: i, err });
      }
    }, startMs);

    timeouts.push(t);
  }

  // Schedule completion
  const completionTimeout = setTimeout(() => {
    if (!stopped) {
      console.log('[ToneEngine] Melody playback complete');
      onComplete();
    }
  }, cumulativeMs + 200);
  timeouts.push(completionTimeout);

  return {
    stop: () => {
      console.log('[ToneEngine] Stopping melody playback');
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
