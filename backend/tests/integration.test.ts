import { describe, test, expect } from "bun:test";
import { api, authenticatedApi, signUpTestUser, expectStatus, connectWebSocket, connectAuthenticatedWebSocket, waitForMessage } from "./helpers";

describe("API Integration Tests", () => {
  // Shared state for chaining tests (e.g., created resource IDs, auth tokens)
  // let authToken: string;
  // let resourceId: string;

  describe("Melody Generation", () => {
    test("Generate melody with valid parameters (youtube_url and base_frequency_hz)", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Test-Mode": "true" },
        body: JSON.stringify({
          youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          base_frequency_hz: 432,
        }),
      });
      await expectStatus(res, 200);
      const data = await res.json();
      expect(data.youtube_url).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
      expect(data.base_frequency_hz).toBe(432);
      expect(data.tempo_bpm).toBeDefined();
      expect(data.title_display).toBeDefined();
      expect(Array.isArray(data.notes)).toBe(true);
    });

    test("Generate melody with optional song_title", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Test-Mode": "true" },
        body: JSON.stringify({
          youtube_url: "https://www.youtube.com/watch?v=test123",
          base_frequency_hz: 528,
          song_title: "Custom Song Title",
        }),
      });
      await expectStatus(res, 200);
      const data = await res.json();
      expect(data.base_frequency_hz).toBe(528);
      expect(data.notes.length).toBeGreaterThan(0);
    });

    test("Generate melody with different frequency", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Test-Mode": "true" },
        body: JSON.stringify({
          youtube_url: "https://www.youtube.com/watch?v=abc123xyz",
          base_frequency_hz: 432,
        }),
      });
      await expectStatus(res, 200);
      const data = await res.json();
      expect(data.base_frequency_hz).toBe(432);
      expect(data.notes.length).toBeGreaterThan(0);
    });

    test("Generate melody missing youtube_url", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          base_frequency_hz: 432,
        }),
      });
      await expectStatus(res, 400);
      const data = await res.json();
      expect(data.error).toBeDefined();
    });

    test("Generate melody without base_frequency_hz (optional parameter)", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Test-Mode": "true" },
        body: JSON.stringify({
          youtube_url: "https://www.youtube.com/watch?v=test",
        }),
      });
      await expectStatus(res, 200);
      const data = await res.json();
      expect(data.youtube_url).toBe("https://www.youtube.com/watch?v=test");
      expect(data.tempo_bpm).toBeDefined();
      expect(data.title_display).toBeDefined();
      expect(Array.isArray(data.notes)).toBe(true);
    });

    test("Generate melody with empty request body", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      await expectStatus(res, 400);
      const data = await res.json();
      expect(data.error).toBeDefined();
    });

    test("Generate melody with invalid frequency type", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          youtube_url: "https://www.youtube.com/watch?v=test",
          base_frequency_hz: "not-a-number",
        }),
      });
      await expectStatus(res, 400);
      const data = await res.json();
      expect(data.error).toBeDefined();
    });

    test("Generate melody with invalid youtube_url type", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          youtube_url: 12345,
          base_frequency_hz: 432,
        }),
      });
      await expectStatus(res, 400);
      const data = await res.json();
      expect(data.error).toBeDefined();
    });

    test("Generate full song melody", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Test-Mode": "true" },
        body: JSON.stringify({
          youtube_url: "https://www.youtube.com/watch?v=fullsong123",
          base_frequency_hz: 440,
          full_song: true,
        }),
      });
      await expectStatus(res, 200);
      const data = await res.json();
      expect(data.section).toBeDefined();
      expect(data.total_duration_ms).toBeDefined();
      expect(Array.isArray(data.notes)).toBe(true);
    });

    test("Generate chorus melody (default)", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Test-Mode": "true" },
        body: JSON.stringify({
          youtube_url: "https://www.youtube.com/watch?v=chorus123",
          base_frequency_hz: 440,
          full_song: false,
        }),
      });
      await expectStatus(res, 200);
      const data = await res.json();
      expect(data.section).toBeDefined();
      expect(data.total_duration_ms).toBeDefined();
      expect(Array.isArray(data.notes)).toBe(true);
    });
  });
});
