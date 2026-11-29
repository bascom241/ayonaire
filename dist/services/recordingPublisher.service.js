import axios from "axios";
import { randomUUID, createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Upload } from "@aws-sdk/lib-storage";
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
const cloudflare = () => {
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    const apiToken = process.env.CLOUDFLARE_STREAM_API_TOKEN;
    const customer = process.env.CLOUDFLARE_STREAM_CUSTOMER_CODE;
    const keyId = process.env.CLOUDFLARE_STREAM_SIGNING_KEY_ID;
    const key = process.env.CLOUDFLARE_STREAM_SIGNING_KEY_PEM;
    if (!account || !/^[a-f0-9]{32}$/i.test(account) || !apiToken || !customer || !/^[a-z0-9-]+$/i.test(customer) || !keyId || !key)
        throw new AppError("Cloudflare Stream is not configured", 503);
    return { account, apiToken, customer, keyId, key };
};
export function signedCloudflareRecordingUrl(videoId) {
    const { customer, keyId, key } = cloudflare();
    const token = jwt.sign({ sub: videoId, kid: keyId, exp: Math.floor(Date.now() / 1000) + 21600 }, Buffer.from(key, "base64").toString("utf8"), { algorithm: "RS256", keyid: keyId });
    return `https://customer-${customer}.cloudflarestream.com/${token}/iframe`;
}
const r2 = () => {
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    const bucket = process.env.CLOUDFLARE_R2_BUCKET;
    const accessKeyId = process.env.CLOUDFLARE_R2_ACCESS_KEY_ID;
    const secretAccessKey = process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY;
    if (!account || !/^[a-f0-9]{32}$/i.test(account) || !bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId || !secretAccessKey)
        throw new AppError("Cloudflare R2 is not configured", 503);
    return { bucket, client: new S3Client({ region: "auto", endpoint: `https://${account}.r2.cloudflarestorage.com`, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true }) };
};
export async function signedR2RecordingUrl(key) {
    if (!/^recordings\/[a-f0-9]{24}\.mp4$/.test(key))
        throw new AppError("Invalid recording key", 500);
    const { bucket, client } = r2();
    return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 21600 });
}
export async function signRecordingVideos(modules) {
    for (const module of modules)
        for (const lesson of module.lessons ?? [])
            for (const video of lesson.videos ?? []) {
                if (typeof video.publicId === "string" && video.publicId.startsWith("bunny-recording:"))
                    video.url = signedRecordingUrl(video.publicId.slice("bunny-recording:".length));
                if (typeof video.publicId === "string" && video.publicId.startsWith("cloudflare-recording:"))
                    video.url = signedCloudflareRecordingUrl(video.publicId.slice("cloudflare-recording:".length));
                if (typeof video.publicId === "string" && video.publicId.startsWith("r2-recording:"))
                    video.url = await signedR2RecordingUrl(video.publicId.slice("r2-recording:".length));
            }
    return modules;
}
export async function enqueueRecording(organizer, fileId, lessonId, userId) {
    r2();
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
        return await recordingJob.create({ organizer: organizer.toLowerCase(), fileId, fileName: data.name, size, lesson: lessonId, requestedBy: userId });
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
            const { bucket, client } = r2();
            if (job.bunnyId || job.cloudflareId)
                throw new Error("Legacy provider job requires manual migration");
            const key = `recordings/${job._id.toString()}.mp4`;
            if (job.status !== "processing") {
                job.status = "uploading";
                await job.save();
                const token = await organizerDriveToken(job.organizer);
                const source = await axios.get(`https://www.googleapis.com/drive/v3/files/${job.fileId}`, { headers: { Authorization: `Bearer ${token}` }, params: { alt: "media" }, responseType: "stream", timeout: 30000 });
                const upload = new Upload({ client, params: { Bucket: bucket, Key: key, Body: source.data, ContentType: "video/mp4", ContentLength: job.size }, queueSize: 1, partSize: 16 * 1024 * 1024, leavePartsOnError: false });
                try {
                    await upload.done();
                }
                catch (error) {
                    source.data.destroy();
                    throw error;
                }
                job.status = "processing";
                await job.save();
            }
            const object = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
            if (object.ContentLength !== job.size)
                throw new Error("Uploaded recording size does not match source");
            const publicId = `r2-recording:${key}`;
            const updated = await lessonModel.updateOne({ _id: job.lesson, "videos.publicId": { $ne: publicId } }, { $push: { videos: { title: job.fileName, url: `https://placeholder.invalid/${key}`, publicId, duration: 0, sourceType: "url", provider: "cloudflare" } } });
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
