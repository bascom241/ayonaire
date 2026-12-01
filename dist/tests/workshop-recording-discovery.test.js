import { describe, expect, it } from "vitest";
import { meetCode } from "../services/workshopRecordingDiscovery.service.js";
describe("workshop recording matching", () => {
    it("extracts a Meet code without trusting the query string", () => {
        expect(meetCode("https://meet.google.com/abc-defg-hij?authuser=1")).toBe("abc-defg-hij");
    });
    it("rejects other hosts and malformed paths", () => {
        expect(meetCode("https://meet.google.com.example.com/abc-defg-hij")).toBeNull();
        expect(meetCode("https://meet.google.com/abc-defg-hij/extra")).toBeNull();
    });
});
