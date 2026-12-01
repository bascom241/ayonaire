import axios from "axios";
import { randomUUID, createHash } from "node:crypto";
import mongoose from "mongoose";
import recordingJob from "../models/recordingJob.model.js";
import lessonModel from "../models/lesson.model.js";
import { organizerDriveToken } from "./recordingDiscovery.service.js";
import { AppError } from "../errors/AppError.js";
const bunnyLibrary = () => {
    const id = process.env.BUNNY_STREAM_LIBRARY_ID;
    const key = process.env.BUNNY_STREAM_API_KEY;
    const tokenKey = process.env.BUNNY_EMBED_TOKEN_KEY;
    if (!id || !/^\d+$/.test(id) || !key || !tokenKey)
        throw new AppError("Bunny Stream is not configured", 503);
    return { id, key, tokenKey };
};
export function signedRecordingUrl(videoId) {
    const { id, tokenKey } = bunnyLibrary();
    const expires = Math.floor(Date.now() / 1000) + 6 * 60 * 60;
    const token = createHash("sha256").update(`${tokenKey}${videoId}${expires}`).digest("hex");
    return `https://player.mediadelivery.net/embed/${id}/${videoId}?token=${token}&expires=${expires}`;
}
export async function signRecordingVideos(modules) {
    for (const module of modules)
        for (const lesson of module.lessons ?? [])
            for (const video of lesson.videos ?? []) {
                if (typeof video.publicId === "string" && video.publicId.startsWith("bunny-recording:"))
                    video.url = signedRecordingUrl(video.publicId.slice("bunny-recording:".length));
            }
    return modules;
}
export async function enqueueRecording(organizer, fileId, lessonId, userId, workshopId) {
    bunnyLibrary();
    if (!mongoose.isValidObjectId(lessonId) || !await lessonModel.exists({ _id: lessonId }))
        throw new AppError("Lesson not found", 404);
    if (!/^[a-zA-Z0-9_-]+$/.test(fileId))
        throw new AppError("Invalid recording ID", 400);
    const token = await organizerDriveToken(organizer);
    const { data } = await axios.get(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
        headers: { Authorization: `Bearer ${token}` }, params: { fields: "id,name,mimeType,size,capabilities(canDownload),trashed" }, timeout: 15000,
    });
    const size = Number(data.size);
    if (data.trashed || data.mimeType !== "video/mp4" || !data.capabilities?.canDownload || !Number.isSafeInteger(size) || size <= 0)
        throw new AppError("Recording is unavailable for download", 400);
    try {
        return await recordingJob.create({ organizer: organizer.toLowerCase(), fileId, fileName: data.name, size, lesson: lessonId, requestedBy: userId, workshop: workshopId });
    }
    catch (error) {
        if (error?.code === 11000)
            throw new AppError("This recording already has a publishing job", 409);
        throw error;
    }
}
const LEASE_MS = 120000;
let running = false;
export async function processRecordingJobs() {
    if (running)
        return;
    running = true;
    let heartbeat;
    try {
        const leaseToken = randomUUID();
        const job = await recordingJob.findOneAndUpdate({ status: { $in: ["queued", "uploading", "processing"] }, $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lt: new Date() } }] }, { $set: { leaseToken, leaseUntil: new Date(Date.now() + LEASE_MS) } }, { new: true, sort: { updatedAt: 1 } }).select("+uploadUrl");
        if (!job)
            return;
        heartbeat = setInterval(() => { void recordingJob.updateOne({ _id: job._id, leaseToken }, { $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => { }); }, 30000);
        try {
            const { id, key } = bunnyLibrary();
            if (job.status === "processing" && !job.bunnyId)
                job.status = "queued";
            const endpoint = `https://video.bunnycdn.com/library/${id}/videos`;
            const headers = { AccessKey: key };
            if (!job.bunnyId) {
                const created = await axios.post(endpoint, { title: job.fileName }, { headers, timeout: 15000 });
                if (typeof created.data.guid !== "string" || !/^[a-f0-9-]{36}$/i.test(created.data.guid))
                    throw new Error("Invalid Bunny video ID");
                job.bunnyId = created.data.guid;
                await job.save();
            }
            if (job.status !== "processing") {
                job.status = "uploading";
                await job.save();
                const token = await organizerDriveToken(job.organizer);
                const source = await axios.get(`https://www.googleapis.com/drive/v3/files/${job.fileId}`, { headers: { Authorization: `Bearer ${token}` }, params: { alt: "media" }, responseType: "stream", timeout: 30000 });
                try {
                    await axios.put(`${endpoint}/${job.bunnyId}`, source.data, { headers: { ...headers, "Content-Type": "application/octet-stream", "Content-Length": job.size }, maxBodyLength: Infinity, timeout: 0 });
                }
                catch (error) {
                    source.data.destroy();
                    throw error;
                }
                job.status = "processing";
                await job.save();
            }
            const { data: video } = await axios.get(`${endpoint}/${job.bunnyId}`, { headers, timeout: 15000 });
            if (video.status === 5 || video.status === 6)
                throw new Error("Bunny video processing failed");
            if (video.status !== 4) {
                job.leaseUntil = undefined;
                job.leaseToken = undefined;
                await job.save();
                return;
            }
            if (!job.bunnyId)
                throw new Error("Missing Bunny video ID");
            const publicId = `bunny-recording:${job.bunnyId}`;
            const replacement = { title: job.fileName, url: signedRecordingUrl(job.bunnyId), publicId, duration: Number(video.length) || 0, sourceType: "url", provider: "bunny" };
            const updated = await lessonModel.updateOne({ _id: job.lesson, "videos.publicId": { $ne: publicId } }, { $push: { videos: replacement } });
            if (!updated.matchedCount && !await lessonModel.exists({ _id: job.lesson, "videos.publicId": publicId }))
                throw new Error("The selected lesson no longer exists");
            job.status = "published";
            job.leaseUntil = undefined;
            job.leaseToken = undefined;
            await job.save();
        }
        catch (error) {
            // Errors are deliberately generic: provider errors can contain credentials.
            job.failedFrom = job.status;
            job.status = "failed";
            job.error = "Transfer or processing failed. Check the server configuration and retry.";
            job.leaseUntil = undefined;
            job.leaseToken = undefined;
            await job.save();
            console.error("Recording job failed", job._id.toString());
        }
    }
    finally {
        if (heartbeat)
            clearInterval(heartbeat);
        running = false;
    }
}
export function startRecordingPublisher() {
    void processRecordingJobs().catch(() => { });
    return setInterval(() => void processRecordingJobs().catch(() => { }), 30000);
}
