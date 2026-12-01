import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { organizerDriveToken } from "../services/recordingDiscovery.service.js";
import { signedRecordingUrl } from "../services/recordingPublisher.service.js";
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
describe("recording security", () => {
    it("rejects impersonation of organizers outside the configured list", async () => {
        vi.stubEnv("GOOGLE_RECORDING_ORGANIZERS", "teacher@example.com");
        await expect(organizerDriveToken("other@example.com")).rejects.toMatchObject({ statusCode: 400 });
    });
    it("signs Bunny playback URLs with an expiry and the embed security key", () => {
        vi.stubEnv("BUNNY_STREAM_LIBRARY_ID", "123");
        vi.stubEnv("BUNNY_STREAM_API_KEY", "library-key");
        vi.stubEnv("BUNNY_EMBED_TOKEN_KEY", "embed-key");
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
        const url = new URL(signedRecordingUrl("video-id"));
        const expires = String(Math.floor(Date.now() / 1000) + 21600);
        expect(url.pathname).toBe("/embed/123/video-id");
        expect(url.searchParams.get("expires")).toBe(expires);
        expect(url.searchParams.get("token")).toBe(createHash("sha256").update(`embed-keyvideo-id${expires}`).digest("hex"));
    });
});
