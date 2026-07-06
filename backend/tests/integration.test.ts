import { describe, test, expect } from "bun:test";
import { api, authenticatedApi, signUpTestUser, expectStatus, connectWebSocket, connectAuthenticatedWebSocket, waitForMessage } from "./helpers";

describe("API Integration Tests", () => {
  // Shared state for chaining tests (e.g., created resource IDs, auth tokens)
  // let authToken: string;
  // let resourceId: string;

  describe("Melody Generation", () => {
    test("Generate melody with valid parameters", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          song_title: "Ethereal Resonance",
          base_frequency_hz: 432,
        }),
      });
      await expectStatus(res, 200);
      const data = await res.json();
      expect(data.song_title).toBe("Ethereal Resonance");
      expect(data.base_frequency_hz).toBe(432);
      expect(data.tempo_bpm).toBeDefined();
      expect(data.title_display).toBeDefined();
      expect(Array.isArray(data.notes)).toBe(true);
    });

    test("Generate melody with different frequency", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          song_title: "Deep Harmony",
          base_frequency_hz: 528,
        }),
      });
      await expectStatus(res, 200);
      const data = await res.json();
      expect(data.base_frequency_hz).toBe(528);
      expect(data.notes.length).toBeGreaterThan(0);
    });

    test("Generate melody missing song_title", async () => {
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

    test("Generate melody missing base_frequency_hz", async () => {
      const res = await api("/api/melody/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          song_title: "Test Song",
        }),
      });
      await expectStatus(res, 400);
      const data = await res.json();
      expect(data.error).toBeDefined();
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
          song_title: "Test Song",
          base_frequency_hz: "not-a-number",
        }),
      });
      await expectStatus(res, 400);
      const data = await res.json();
      expect(data.error).toBeDefined();
    });
  });
});
