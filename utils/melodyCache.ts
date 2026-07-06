import * as FileSystem from 'expo-file-system/legacy';
import { MelodyNote } from '@/utils/toneEngine';

const CACHE_FILE = FileSystem.cacheDirectory + 'melody_cache.json';

type CacheStore = Record<string, MelodyNote[]>;

function cacheKey(songTitle: string, frequency: number): string {
  return `${songTitle.toLowerCase().trim()}_${frequency}`;
}

async function readCache(): Promise<CacheStore> {
  try {
    const info = await FileSystem.getInfoAsync(CACHE_FILE);
    if (!info.exists) {
      return {};
    }
    const raw = await FileSystem.readAsStringAsync(CACHE_FILE, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    return JSON.parse(raw) as CacheStore;
  } catch {
    return {};
  }
}

async function writeCache(store: CacheStore): Promise<void> {
  await FileSystem.writeAsStringAsync(CACHE_FILE, JSON.stringify(store), {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

export async function getCachedMelody(
  songTitle: string,
  frequency: number
): Promise<MelodyNote[] | null> {
  const store = await readCache();
  const key = cacheKey(songTitle, frequency);
  const hit = store[key];
  if (hit && Array.isArray(hit) && hit.length > 0) {
    console.log(`[MelodyCache] Cache hit for "${songTitle}" at ${frequency}Hz`, { noteCount: hit.length });
    return hit;
  }
  console.log(`[MelodyCache] Cache miss for "${songTitle}" at ${frequency}Hz`);
  return null;
}

export async function setCachedMelody(
  songTitle: string,
  frequency: number,
  notes: MelodyNote[]
): Promise<void> {
  const store = await readCache();
  const key = cacheKey(songTitle, frequency);
  store[key] = notes;
  await writeCache(store);
  console.log(`[MelodyCache] Saved ${notes.length} notes for "${songTitle}" at ${frequency}Hz`);
}

export async function clearMelodyCache(): Promise<void> {
  try {
    await FileSystem.deleteAsync(CACHE_FILE, { idempotent: true });
    console.log('[MelodyCache] Cache cleared');
  } catch (err) {
    console.warn('[MelodyCache] Failed to clear cache', err);
  }
}
