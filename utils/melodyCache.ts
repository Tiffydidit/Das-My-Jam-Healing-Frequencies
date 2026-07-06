import { MelodyNote } from '@/utils/toneEngine';

// In-memory cache — fully cross-platform (no file system required)
const memoryCache = new Map<string, MelodyNote[]>();

function cacheKey(songTitle: string, frequency: number): string {
  return `${songTitle.toLowerCase().trim()}_${frequency}`;
}

export async function getCachedMelody(
  songTitle: string,
  frequency: number
): Promise<MelodyNote[] | null> {
  const key = cacheKey(songTitle, frequency);
  const hit = memoryCache.get(key);
  if (hit && hit.length > 0) {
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
  const key = cacheKey(songTitle, frequency);
  memoryCache.set(key, notes);
  console.log(`[MelodyCache] Saved ${notes.length} notes for "${songTitle}" at ${frequency}Hz`);
}

export async function clearMelodyCache(): Promise<void> {
  memoryCache.clear();
  console.log('[MelodyCache] Cache cleared');
}
