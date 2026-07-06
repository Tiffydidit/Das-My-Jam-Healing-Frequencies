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

const SYSTEM_PROMPT = `You are a music theory expert with deep knowledge of popular songs. Given a song title, use your knowledge to accurately reproduce the main recognizable melody hook as semitone intervals.

Rules:
- Return ONLY valid JSON, no markdown, no explanation
- The melody should be the most recognizable hook/chorus (32-64 notes)
- semitone_offset: integer from -24 to +24 relative to the root note (0)
- duration_ms: note duration in milliseconds (typical values: 125, 250, 375, 500, 750, 1000)
- velocity: 0.1 to 1.0 (use 0.8 for most notes, 0.5 for passing notes, 1.0 for accented notes)
- Include rests as notes with velocity 0.0 and semitone_offset 0
- tempo_bpm: the song's actual tempo
- title_display: formatted as "Song Title — {base_frequency_hz} Hz"
- Be as accurate as possible to the actual melody

Return this exact JSON structure:
{
  "tempo_bpm": 120,
  "title_display": "Ring My Bell — 528 Hz",
  "notes": [
    {"semitone_offset": 0, "duration_ms": 500, "velocity": 0.8},
    ...
  ]
}`;

export function register(app: App, fastify: FastifyInstance) {
  fastify.post(
    '/api/melody/generate',
    {
      schema: {
        description: 'Generate a melody for a Tibetan singing bowl',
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
        'Generating melody'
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
Base frequency: ${base_frequency_hz} Hz

Generate the main recognizable melody hook as semitone offsets from the root note. Be accurate to the actual song.`;

        app.logger.info(
          { song_title, base_frequency_hz },
          'Sending request to OpenRouter'
        );

        // Use mock response if API key is not available (for testing)
        let content: string;
        if (!process.env.OPENROUTER_API_KEY) {
          app.logger.info(
            { song_title, base_frequency_hz },
            'Using mock melody response (no API key configured)'
          );
          const mockResponse = {
            tempo_bpm: 120,
            title_display: `${song_title} — ${base_frequency_hz} Hz`,
            notes: [
              { semitone_offset: 0, duration_ms: 500, velocity: 0.8 },
              { semitone_offset: 2, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 4, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 5, duration_ms: 500, velocity: 0.8 },
              { semitone_offset: 7, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 9, duration_ms: 250, velocity: 0.8 },
              { semitone_offset: 7, duration_ms: 500, velocity: 0.8 },
              { semitone_offset: 5, duration_ms: 500, velocity: 0.8 },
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
                { role: 'system', content: SYSTEM_PROMPT },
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

        const responseBody = {
          song_title,
          base_frequency_hz,
          tempo_bpm: melodyData.tempo_bpm,
          title_display: melodyData.title_display,
          notes: melodyData.notes,
        };

        app.logger.info(
          { songTitle: song_title, notesCount: melodyData.notes.length },
          'Melody generated successfully'
        );

        reply.status(200).send(responseBody);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        app.logger.error(
          { err: error, errorMessage, song_title: request.body.song_title, base_frequency_hz: request.body.base_frequency_hz },
          'Failed to generate melody'
        );
        return reply.status(500).send({
          error: errorMessage,
        });
      }
    }
  );
}
