import { afterAll } from "bun:test";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3001";

/**
 * Mock YouTube oEmbed API and OpenRouter API calls for testing.
 */
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

  // Intercept YouTube oEmbed API calls
  if (url.includes('youtube.com/oembed')) {
    const urlParams = new URL(url).searchParams;
    const youtubeUrl = urlParams.get('url') || '';

    // Extract video ID from YouTube URL for realistic mock
    let videoId = '';
    try {
      const videoUrlObj = new URL(youtubeUrl);
      if (videoUrlObj.hostname.includes('youtu.be')) {
        videoId = videoUrlObj.pathname.slice(1);
      } else {
        videoId = videoUrlObj.searchParams.get('v') || 'unknown';
      }
    } catch {
      videoId = 'unknown';
    }

    return new Response(
      JSON.stringify({
        title: `Song from ${videoId}`,
        author_name: 'Artist - Topic',
        thumbnail_url: 'https://i.ytimg.com/vi/' + videoId + '/default.jpg',
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  // Intercept OpenRouter API calls
  if (url.includes('openrouter.ai')) {
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    // Check if this is a full song or chorus request
    const messages = body?.messages || [];
    const isFullSong = messages.some((m: any) => m.content?.includes('complete melody'));

    if (isFullSong) {
      // Full song mock response
      const mockResponse = {
        total_duration_ms: 180000,
        notes: [
          { semitone_offset: 0, duration_ms: 500, velocity: 0.8 },
          { semitone_offset: 2, duration_ms: 250, velocity: 0.8 },
          { semitone_offset: 4, duration_ms: 250, velocity: 0.8 },
          { semitone_offset: 5, duration_ms: 500, velocity: 0.8 },
          { semitone_offset: 7, duration_ms: 250, velocity: 0.8 },
          { semitone_offset: 9, duration_ms: 250, velocity: 0.8 },
        ],
      };
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify(mockResponse),
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    } else {
      // Chorus mock response
      const mockResponse = {
        tempo_bpm: 120,
        title_display: 'Test Song',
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
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify(mockResponse),
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
  }

  // Pass through to original fetch for all other requests
  return originalFetch(input, init);
};

/**
 * Strip Content-Type: application/json when there's no body.
 */
function sanitizeOptions(options?: RequestInit): RequestInit | undefined {
  if (!options?.headers || options.body) return options;
  const headers = new Headers(options.headers);
  if (headers.get("content-type")?.includes("application/json")) {
    headers.delete("content-type");
  }
  const entries = [...headers.entries()];
  return {
    ...options,
    headers: entries.length > 0 ? Object.fromEntries(entries) : undefined,
  };
}

/**
 * Make a request to the API under test.
 */
export async function api(
  path: string,
  options?: RequestInit
): Promise<Response> {
  return fetch(`${BASE_URL}${path}`, sanitizeOptions(options));
}

/**
 * Make an authenticated request to the API under test.
 */
export async function authenticatedApi(
  path: string,
  token: string,
  options?: RequestInit
): Promise<Response> {
  const sanitized = sanitizeOptions(options);
  return fetch(`${BASE_URL}${path}`, {
    ...sanitized,
    headers: {
      ...sanitized?.headers,
      Authorization: `Bearer ${token}`,
    },
  });
}

export interface TestUser {
  token: string;
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    image: string | null;
    createdAt: string;
    updatedAt: string;
  };
}

/**
 * Sign up a test user and return the token and user object.
 */
export async function signUpTestUser(): Promise<TestUser> {
  const id = crypto.randomUUID();
  const res = await api("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Test User",
      email: `testuser+${id}@example.com`,
      password: "TestPassword123!",
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to sign up test user (${res.status}): ${body}`);
  }

  const data = (await res.json()) as TestUser;

  // Auto-register cleanup so the test file doesn't need to
  afterAll(async () => {
    await deleteTestUser(data.token);
  });

  return data;
}

/**
 * Assert response status and include response body in error on mismatch.
 * Use instead of expect(res.status).toBe(x) for better error messages.
 */
export async function expectStatus(res: Response, ...expected: number[]): Promise<void> {
  if (!expected.includes(res.status)) {
    let body = await res.clone().text().catch(() => "(unable to read body)");
    if (body.length > 500) body = body.slice(0, 500) + "...";
    const path = new URL(res.url).pathname + new URL(res.url).search;
    console.error(`${path} — Expected ${expected.join("|")}, got ${res.status} — ${body}`);
    throw ``;
  }
}

/**
 * Delete the test user (cleanup).
 */
export async function deleteTestUser(token: string): Promise<void> {
  await authenticatedApi("/api/auth/delete-user", token, {
    method: "POST",
  });
}

/**
 * Create a dummy file for multipart upload testing.
 * Returns a File object that can be appended to FormData.
 */
export function createTestFile(filename = "test.txt", content = "test file content", type = "text/plain"): File {
  return new File([content], filename, { type });
}

const WS_URL = BASE_URL.replace(/^http/, "ws");

/**
 * Connect to a WebSocket endpoint. Resolves when the connection is open.
 */
export async function connectWebSocket(path: string): Promise<WebSocket> {
  const url = new URL(path, WS_URL);
  const ws = new WebSocket(url.toString());
  return new Promise((resolve, reject) => {
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error(`WebSocket connection failed: ${url}`));
    setTimeout(() => { ws.close(); reject(new Error("WebSocket connection timeout")); }, 5000);
  });
}

/**
 * Connect to an authenticated WebSocket endpoint.
 * Sends the token as the first message and waits for the authentication response.
 */
export async function connectAuthenticatedWebSocket(path: string, token: string): Promise<WebSocket> {
  const ws = await connectWebSocket(path);
  ws.send(token);
  const response = await waitForMessage(ws);
  const data = JSON.parse(response);
  if (data.error) {
    ws.close();
    throw new Error(`WebSocket auth failed: ${data.error}`);
  }
  return ws;
}

/**
 * Wait for the next message on a WebSocket.
 */
export function waitForMessage(ws: WebSocket, timeout = 5000): Promise<string> {
  return new Promise((resolve, reject) => {
    ws.onmessage = (event) => resolve(String(event.data));
    setTimeout(() => reject(new Error("WebSocket message timeout")), timeout);
  });
}
