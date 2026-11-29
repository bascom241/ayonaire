import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash, generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { organizerDriveToken } from "../services/recordingDiscovery.service.js";
import { signedRecordingUrl, signedCloudflareRecordingUrl, signedR2RecordingUrl } from "../services/recordingPublisher.service.js";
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
    it("creates a verifiable Cloudflare playback token", () => {
        const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
        vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a".repeat(32));
        vi.stubEnv("CLOUDFLARE_STREAM_API_TOKEN", "api-token");
        vi.stubEnv("CLOUDFLARE_STREAM_CUSTOMER_CODE", "example");
        vi.stubEnv("CLOUDFLARE_STREAM_SIGNING_KEY_ID", "key-id");
        vi.stubEnv("CLOUDFLARE_STREAM_SIGNING_KEY_PEM", Buffer.from(keys.privateKey.export({ type: "pkcs1", format: "pem" })).toString("base64"));
        const url = new URL(signedCloudflareRecordingUrl("video-id"));
        expect(url.hostname).toBe("customer-example.cloudflarestream.com");
        const token = url.pathname.split("/")[1];
        expect(jwt.verify(token, keys.publicKey, { algorithms: ["RS256"] })).toMatchObject({ sub: "video-id", kid: "key-id" });
    });
    it("creates a temporary R2 GET link without exposing the secret key", async () => {
        vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a".repeat(32));
        vi.stubEnv("CLOUDFLARE_R2_BUCKET", "recordings");
        vi.stubEnv("CLOUDFLARE_R2_ACCESS_KEY_ID", "access-key");
        vi.stubEnv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", "private-secret");
        const url = new URL(await signedR2RecordingUrl(`recordings/${"b".repeat(24)}.mp4`));
        expect(url.hostname).toBe(`${"a".repeat(32)}.r2.cloudflarestorage.com`);
        expect(url.pathname).toBe(`/recordings/recordings/${"b".repeat(24)}.mp4`);
        expect(url.searchParams.get("X-Amz-Expires")).toBe("21600");
        expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
        expect(url.href).not.toContain("private-secret");
        await expect(signedR2RecordingUrl("../other-file")).rejects.toThrow("Invalid recording key");
    });
});
