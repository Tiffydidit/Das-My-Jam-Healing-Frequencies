import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { App } from '../index.js';

interface GenerateMelodyBody {
  song_title: string;
  base_frequency_hz: number;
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
  song_title: string;
  base_frequency_hz: number;
  tempo_bpm: number;
  title_display: string;
  section: string;
  notes: Note[];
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
        description: 'Generate a chorus melody for a Tibetan singing bowl',
        tags: ['melody'],
        body: {
          type: 'object',
          required: ['song_title', 'base_frequency_hz'],
          properties: {
            song_title: { type: 'string', description: 'The title of the song' },
            base_frequency_hz: {
              type: 'number',
              description: 'Base frequency in Hz',
            },
          },
        },
        response: {
          200: {
            description: 'Melody generated successfully',
            type: 'object',
            properties: {
              song_title: { type: 'string' },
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
      const { song_title, base_frequency_hz } = request.body;

      app.logger.info(
        { song_title, base_frequency_hz },
        'Generating chorus melody'
      );

      if (!song_title || base_frequency_hz === undefined) {
        app.logger.warn(
          { song_title, base_frequency_hz },
          'Missing required parameters'
        );
        return reply.status(400).send({
          error: 'Missing required parameters: song_title and base_frequency_hz',
        });
      }

      try {
        const userMessage = `Song: "${song_title}"

Transcribe the chorus melody of this song as semitone offsets from the root note.`;

        app.logger.info(
          { song_title, base_frequency_hz },
          'Sending request to OpenRouter for chorus melody'
        );

        // Use mock response if API key is not available (for testing)
        let content: string;
        if (!process.env.OPENROUTER_API_KEY) {
          app.logger.info(
            { song_title, base_frequency_hz },
            'Using mock chorus melody response (no API key configured)'
          );
          const mockResponse = {
            tempo_bpm: 120,
            title_display: song_title,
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
              { status: response.status, errorText, song_title, base_frequency_hz },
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
          { songTitle: song_title, originalNotesCount: melodyData.notes.length, loopedNotesCount: loopedNotes.length },
          'Chorus melody looped and trimmed'
        );

        const responseBody: FinalResponse = {
          song_title,
          base_frequency_hz,
          tempo_bpm: melodyData.tempo_bpm,
          title_display: `${melodyData.title_display} — Chorus`,
          section: 'chorus',
          notes: loopedNotes,
        };

        app.logger.info(
          { songTitle: song_title, section: 'chorus', finalNotesCount: loopedNotes.length },
          'Chorus melody generated successfully'
        );

        reply.status(200).send(responseBody);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        app.logger.error(
          { err: error, errorMessage, song_title: request.body.song_title, base_frequency_hz: request.body.base_frequency_hz },
          'Failed to generate chorus melody'
        );
        return reply.status(500).send({
          error: errorMessage,
        });
      }
    }
  );
}
