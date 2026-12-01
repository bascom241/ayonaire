import { Router } from "express";
import { authorize, restrictTo } from "../middlewares/auth.middleware.js";
import { listOrganizerRecordings, recordingOrganizers } from "../services/recordingDiscovery.service.js";
import { enqueueRecording } from "../services/recordingPublisher.service.js";
import workshopModel from "../models/workshop.model.js";
import recordingJob from "../models/recordingJob.model.js";
import lessonModel from "../models/lesson.model.js";
import { AppError } from "../errors/AppError.js";
const router = Router();
router.use(authorize, restrictTo("admin"));
router.get("/organizers", (_req, res) => { res.json({ success: true, data: recordingOrganizers() }); });
router.get("/lessons", async (_req, res, next) => {
    try {
        res.json({ success: true, data: await lessonModel.find().select("title course module order").populate("course", "title").populate("module", "title").sort({ title: 1 }).lean() });
    }
    catch (error) {
        next(error);
    }
});
router.get("/workshops", async (_req, res, next) => {
    try {
        const workshops = await workshopModel.find({ recordingOrganizer: { $exists: true, $ne: "" } }).select("title endDate recordingOrganizer recordingDiscoveryStatus lesson").sort({ endDate: -1 }).limit(200).lean();
        const jobs = await recordingJob.find({ workshop: { $in: workshops.map(w => w._id) } }).select("workshop status error fileName").lean();
        res.json({ success: true, data: workshops.map(w => ({ ...w, jobs: jobs.filter(j => String(j.workshop) === String(w._id)) })) });
    }
    catch (error) {
        next(error);
    }
});
router.get("/jobs", async (_req, res, next) => {
    try {
        res.json({ success: true, data: await recordingJob.find().select("organizer fileId fileName lesson status error createdAt updatedAt").sort({ createdAt: -1 }).limit(200).lean() });
    }
    catch (error) {
        next(error);
    }
});
router.post("/jobs", async (req, res, next) => {
    try {
        if (typeof req.body.organizer !== "string" || typeof req.body.fileId !== "string" || typeof req.body.lessonId !== "string")
            return res.status(400).json({ success: false, message: "Organizer, recording and lesson are required" });
        const job = await enqueueRecording(req.body.organizer, req.body.fileId, req.body.lessonId, req.user.id);
        return res.status(202).json({ success: true, data: { id: job.id, status: job.status } });
    }
    catch (error) {
        next(error instanceof AppError ? error : new AppError("Could not access the recording provider", 502));
    }
});
router.post("/jobs/:id/retry", async (req, res, next) => {
    try {
        const failed = await recordingJob.findOne({ _id: req.params.id, status: "failed" });
        if (!failed)
            return res.status(404).json({ success: false, message: "Failed job not found" });
        const job = await recordingJob.findOneAndUpdate({ _id: failed._id, status: "failed" }, { $set: { status: failed.bunnyId ? "queued" : failed.failedFrom === "processing" ? "processing" : "queued" }, $unset: { error: 1, leaseUntil: 1, leaseToken: 1 } }, { new: true });
        if (!job)
            return res.status(404).json({ success: false, message: "Failed job not found" });
        return res.json({ success: true });
    }
    catch (error) {
        next(error instanceof AppError ? error : new AppError("Could not access the recording provider", 502));
    }
});
router.get("/drive", async (req, res, next) => {
    try {
        const organizer = typeof req.query.organizer === "string" ? req.query.organizer : "";
        const pageToken = typeof req.query.pageToken === "string" ? req.query.pageToken : undefined;
        const data = await listOrganizerRecordings(organizer, pageToken);
        res.json({ success: true, data });
    }
    catch (error) {
        next(error instanceof AppError ? error : new AppError("Could not access the recording provider", 502));
    }
});
export default router;
