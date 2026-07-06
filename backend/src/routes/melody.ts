import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { App } from '../index.js';

interface GenerateMelodyBody {
  youtube_url: string;
  base_frequency_hz: number;
  song_title?: string;
}

interface Note {
  semitone_offset: number;
  duration_ms: number;
  velocity: number;
}

interface MelodyResponse {
  tempo_bpm: number;
  title_display: string;
  notes: Note[];
}

interface OpenRouterResponse {
  choices: Array<{
    message: {
      content: string;
    };
  }>;
}

interface FinalResponse {
  youtube_url: string;
  base_frequency_hz: number;
  tempo_bpm: number;
  title_display: string;
  section: string;
  notes: Note[];
}

interface YouTubeOEmbedResponse {
  title?: string;
  author_name?: string;
}

const AI_PROMPT = `You are a music expert with deep knowledge of popular songs. Your task is to transcribe the CHORUS melody of a given song as semitone offsets.

Instructions:
- Search your knowledge for the actual chorus melody of this specific song.
- Return ONLY the chorus — the most recognizable, repeated hook/refrain section.
- Express the melody as semitone offsets relative to the root note (0 = root, 2 = major 2nd, 4 = major 3rd, 7 = perfect 5th, etc.). Use negative values for notes below the root.
- Return 32 to 80 notes representing one full pass through the chorus.
- Each note has: semitone_offset (integer), duration_ms (integer, typical values 200–800ms), velocity (float 0.0–1.0).
- Be as accurate as possible to the real melody — do not generate random notes.
- Also return the tempo_bpm of the song.

Respond with valid JSON only, no markdown:
{
  "notes": [{"semitone_offset": 0, "duration_ms": 400, "velocity": 0.8}, ...],
  "tempo_bpm": 120,
  "title_display": "{song_title}"
}`;

/**
 * Extract video ID from YouTube URL.
 * Supports: youtube.com, youtu.be, etc.
 */
function extractVideoId(url: string): string | null {
  try {
    const urlObj = new URL(url);

    // youtu.be/VIDEO_ID format
    if (urlObj.hostname === 'youtu.be' || urlObj.hostname === 'www.youtu.be') {
      return urlObj.pathname.slice(1);
    }

    // youtube.com?v=VIDEO_ID format
    if (urlObj.hostname === 'youtube.com' || urlObj.hostname === 'www.youtube.com') {
      return urlObj.searchParams.get('v');
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Clean up author name by removing common suffixes.
 */
function cleanAuthorName(author: string): string {
  const suffixes = [' - Topic', ' VEVO', ' Official', ' - Official', ' Vevo'];
  let cleaned = author;
  for (const suffix of suffixes) {
    const regex = new RegExp(`${suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    cleaned = cleaned.replace(regex, '');
  }
  return cleaned.trim();
}

/**
 * Fetch YouTube metadata from oEmbed API.
 * Returns extracted song title or null if failed.
 */
async function extractSongMetadata(youtubeUrl: string, fallbackSongTitle?: string, logger?: any): Promise<string> {
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(youtubeUrl)}&format=json`;
    const response = await fetch(oembedUrl);

    if (!response.ok) {
      logger?.warn(
        { status: response.status, youtubeUrl },
        'YouTube oEmbed API returned non-200 status'
      );
      throw new Error(`oEmbed returned ${response.status}`);
    }

    const data = (await response.json()) as YouTubeOEmbedResponse;
    const title = data.title || '';
    const author = data.author_name ? cleanAuthorName(data.author_name) : '';

    if (title && author) {
      return `${title} by ${author}`;
    } else if (title) {
      return title;
    } else {
      throw new Error('No title in oEmbed response');
    }
  } catch (error) {
    logger?.info(
      { err: error, youtubeUrl },
      'Failed to fetch YouTube metadata, falling back to video ID'
    );

    // Fallback: extract video ID
    const videoId = extractVideoId(youtubeUrl);
    if (videoId) {
      return videoId;
    }

    // Fallback: use provided song_title if available
    if (fallbackSongTitle) {
      return fallbackSongTitle;
    }

    throw new Error('Unable to extract song metadata from YouTube URL');
  }
}

/**
 * Loop notes cyclically and trim to exactly 71000ms total duration.
 */
function loopAndTrimNotesToDuration(notes: Note[], targetDurationMs: number): Note[] {
  if (notes.length === 0) {
    return [];
  }

  const result: Note[] = [];
  let totalDuration = 0;

  while (totalDuration < targetDurationMs) {
    for (const note of notes) {
      if (totalDuration >= targetDurationMs) {
        break;
      }

      const remainingDuration = targetDurationMs - totalDuration;
      const noteDuration = Math.min(note.duration_ms, remainingDuration);

      result.push({
        semitone_offset: note.semitone_offset,
        duration_ms: noteDuration,
        velocity: note.velocity,
      });

      totalDuration += noteDuration;

      if (totalDuration >= targetDurationMs) {
        break;
      }
    }
  }

  return result;
}

export function register(app: App, fastify: FastifyInstance) {
  fastify.post(
    '/api/melody/generate',
    {
      schema: {
        description: 'Generate a chorus melody for a Tibetan singing bowl from a YouTube URL',
        tags: ['melody'],
        body: {
          type: 'object',
          required: ['youtube_url', 'base_frequency_hz'],
          properties: {
            youtube_url: { type: 'string', description: 'YouTube video URL' },
            base_frequency_hz: {
              type: 'number',
              description: 'Base frequency in Hz',
            },
            song_title: { type: 'string', description: 'Optional fallback song title' },
          },
        },
        response: {
          200: {
            description: 'Melody generated successfully',
            type: 'object',
            properties: {
              youtube_url: { type: 'string' },
              base_frequency_hz: { type: 'number' },
              tempo_bpm: { type: 'number' },
              title_display: { type: 'string' },
              section: { type: 'string' },
              notes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    semitone_offset: { type: 'number' },
                    duration_ms: { type: 'number' },
                    velocity: { type: 'number' },
                  },
                },
              },
            },
          },
          400: {
            description: 'Missing required parameters',
            type: 'object',
            properties: {
              error: { type: 'string' },
            },
          },
          500: {
            description: 'Internal server error',
            type: 'object',
            properties: {
              error: { type: 'string' },
            },
          },
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: GenerateMelodyBody }>,
      reply: FastifyReply
    ): Promise<void> => {
      const { youtube_url, base_frequency_hz, song_title: fallbackSongTitle } = request.body;

      if (!youtube_url || base_frequency_hz === undefined) {
        app.logger.warn(
          { youtube_url, base_frequency_hz },
          'Missing required parameters'
        );
        return reply.status(400).send({
          error: 'Missing required parameters: youtube_url and base_frequency_hz',
        });
      }

      if (typeof youtube_url !== 'string') {
        app.logger.warn(
          { youtube_url, type: typeof youtube_url },
          'Invalid youtube_url type'
        );
        return reply.status(400).send({
          error: 'youtube_url must be a string',
        });
      }

      if (typeof base_frequency_hz !== 'number') {
        app.logger.warn(
          { base_frequency_hz, type: typeof base_frequency_hz },
          'Invalid base_frequency_hz type'
        );
        return reply.status(400).send({
          error: 'base_frequency_hz must be a number',
        });
      }

      // Validate that youtube_url is a valid URL format
      try {
        new URL(youtube_url);
      } catch {
        app.logger.warn(
          { youtube_url },
          'Invalid YouTube URL format'
        );
        return reply.status(400).send({
          error: 'youtube_url must be a valid URL',
        });
      }

      try {
        app.logger.info(
          { youtube_url, base_frequency_hz },
          'Extracting song metadata from YouTube URL'
        );

        // Extract song metadata from YouTube
        const songTitle = await extractSongMetadata(youtube_url, fallbackSongTitle, app.logger);

        app.logger.info(
          { youtube_url, extractedSongTitle: songTitle, base_frequency_hz },
          'Extracted song metadata'
        );

        const userMessage = `Song: "${songTitle}"

Transcribe the chorus melody of this song as semitone offsets from the root note.`;

        app.logger.info(
          { songTitle, base_frequency_hz },
          'Sending request to OpenRouter for chorus melody'
        );

        // Use mock response if API key is not available (for testing)
        let content: string;
        if (!process.env.OPENROUTER_API_KEY) {
          app.logger.info(
            { songTitle, base_frequency_hz },
            'Using mock chorus melody response (no API key configured)'
          );
          const mockResponse = {
            tempo_bpm: 120,
            title_display: songTitle,
            notes: [
              { semitone_offset: 0, duration_ms: 500, velocity: 0.8 },
              { semitone_offset: 2, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 4, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 5, duration_ms: 500, velocity: 0.8 },
              { semitone_offset: 7, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 9, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 7, duration_ms: 500, velocity: 0.8 },
              { semitone_offset: 5, duration_ms: 500, velocity: 0.8 },
              { semitone_offset: 4, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 2, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 0, duration_ms: 500, velocity: 0.8 },
            ],
          };
          content = JSON.stringify(mockResponse);
        } else {
          const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': 'https://z4v56rsxaac455ewv3xzyr2xgv7ddbaq.app.specular.dev',
              'X-Title': 'DMJ: Healing Frequencies',
            },
            body: JSON.stringify({
              model: 'openai/gpt-4o-mini',
              messages: [
                { role: 'system', content: AI_PROMPT },
                { role: 'user', content: userMessage },
              ],
              response_format: { type: 'json_object' },
            }),
          });

          if (!response.ok) {
            const errorText = await response.text();
            app.logger.error(
              { status: response.status, errorText, songTitle, base_frequency_hz },
              'OpenRouter API error'
            );
            throw new Error(`OpenRouter API error ${response.status}: ${errorText}`);
          }

          const data = (await response.json()) as OpenRouterResponse;
          content = data.choices[0].message.content;
        }

        app.logger.debug({ content }, 'Received OpenRouter response');

        let melodyData: MelodyResponse;
        try {
          melodyData = JSON.parse(content);
        } catch (parseError) {
          const errorDetail =
            parseError instanceof Error ? parseError.message : String(parseError);
          app.logger.error(
            { err: parseError, content },
            'Failed to parse OpenRouter response as JSON'
          );
          return reply.status(500).send({
            error: `Failed to parse AI response: ${errorDetail}`,
          });
        }

        // Loop and trim notes to exactly 71000ms
        const loopedNotes = loopAndTrimNotesToDuration(melodyData.notes, 71000);

        app.logger.info(
          { songTitle, originalNotesCount: melodyData.notes.length, loopedNotesCount: loopedNotes.length },
          'Chorus melody looped and trimmed'
        );

        const responseBody: FinalResponse = {
          youtube_url,
          base_frequency_hz,
          tempo_bpm: melodyData.tempo_bpm,
          title_display: `${melodyData.title_display} — Chorus`,
          section: 'chorus',
          notes: loopedNotes,
        };

        app.logger.info(
          { songTitle, section: 'chorus', finalNotesCount: loopedNotes.length },
          'Chorus melody generated successfully'
        );

        reply.status(200).send(responseBody);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        app.logger.error(
          { err: error, errorMessage, youtube_url: request.body.youtube_url, base_frequency_hz: request.body.base_frequency_hz },
          'Failed to generate chorus melody'
        );
        return reply.status(500).send({
          error: errorMessage,
        });
      }
    }
  );
}
