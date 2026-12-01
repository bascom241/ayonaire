import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { organizerDriveToken } from "../services/recordingDiscovery.service.js";
import { signRecordingVideos, signedRecordingUrl } from "../services/recordingPublisher.service.js";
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
    it("returns a fresh Bunny iframe URL while retaining the frontend video fields", async () => {
        vi.stubEnv("BUNNY_STREAM_LIBRARY_ID", "123");
        vi.stubEnv("BUNNY_STREAM_API_KEY", "library-key");
        vi.stubEnv("BUNNY_EMBED_TOKEN_KEY", "embed-key");
        const modules = [{ lessons: [{ videos: [{ title: "Recording", url: "expired", publicId: "bunny-recording:video-id", sourceType: "url", provider: "bunny" }] }] }];
        const result = await signRecordingVideos(modules);
        const video = result[0].lessons[0].videos[0];
        expect(video).toMatchObject({ title: "Recording", publicId: "bunny-recording:video-id", sourceType: "url", provider: "bunny" });
        expect(new URL(video.url).hostname).toBe("player.mediadelivery.net");
        expect(new URL(video.url).pathname).toBe("/embed/123/video-id");
        expect(new URL(video.url).searchParams.get("token")).toBeTruthy();
    });
});
