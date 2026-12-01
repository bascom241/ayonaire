import axios from "axios";
import workshopModel from "../models/workshop.model.js";
import recordingJob from "../models/recordingJob.model.js";
import { organizerDriveToken } from "./recordingDiscovery.service.js";
import { enqueueRecording } from "./recordingPublisher.service.js";
// Match a single meeting instance within the scheduled window. Ambiguous matches
// are left for review; a reused Meet link alone is never enough to publish.
export function meetCode(link) {
    try {
        const url = new URL(link);
        const match = url.hostname === "meet.google.com" && url.pathname.match(/^\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/i);
        return match ? match[1].toLowerCase() : null;
    }
    catch {
        return null;
    }
}
let running = false;
export async function discoverWorkshopRecordings() {
    if (running)
        return;
    running = true;
    try {
        const now = Date.now();
        const workshops = await workshopModel.find({ recordingOrganizer: { $exists: true, $ne: "" }, "platform.type": "googleMeet", endDate: { $lt: new Date(now), $gt: new Date(now - 29 * 86400000) }, recordingDiscoveryStatus: { $ne: "attention" } }).lean();
        for (const workshop of workshops) {
            try {
                const code = meetCode(workshop.platform.link);
                if (!code || !workshop.createdBy) {
                    await workshopModel.updateOne({ _id: workshop._id }, { recordingDiscoveryStatus: "attention" });
                    continue;
                }
                const start = new Date(workshop.startDate.getTime() - 60 * 60000);
                const end = new Date(workshop.endDate.getTime() + 60 * 60000);
                const nearby = await workshopModel.find({ _id: { $ne: workshop._id }, startDate: { $lte: new Date(end.getTime() + 60 * 60000) }, endDate: { $gte: new Date(start.getTime() - 60 * 60000) } }).lean();
                const overlaps = nearby.filter(w => meetCode(w.platform.link) === code);
                if (overlaps.length) {
                    await workshopModel.updateOne({ _id: workshop._id }, { recordingDiscoveryStatus: "attention" });
                    continue;
                }
                const token = await organizerDriveToken(workshop.recordingOrganizer, true);
                const headers = { Authorization: `Bearer ${token}` };
                const conferences = await axios.get("https://meet.googleapis.com/v2/conferenceRecords", { headers, timeout: 15000, params: { filter: `space.meeting_code = "${code}" AND start_time >= "${start.toISOString()}" AND start_time <= "${end.toISOString()}"`, pageSize: 100 } });
                if (workshop.recordingDiscoveryStatus === "error")
                    await workshopModel.updateOne({ _id: workshop._id }, { recordingDiscoveryStatus: "waiting" });
                const matches = conferences.data.conferenceRecords ?? [];
                if (matches.length > 1 || conferences.data.nextPageToken) {
                    await workshopModel.updateOne({ _id: workshop._id }, { recordingDiscoveryStatus: "attention" });
                    continue;
                }
                if (!matches.length)
                    continue;
                const recordings = await axios.get(`https://meet.googleapis.com/v2/${matches[0].name}/recordings`, { headers, timeout: 15000, params: { pageSize: 100 } });
                if (recordings.data.nextPageToken) {
                    await workshopModel.updateOne({ _id: workshop._id }, { recordingDiscoveryStatus: "attention" });
                    continue;
                }
                for (const recording of recordings.data.recordings ?? []) {
                    const fileId = recording.driveDestination?.file?.replace(/^files\//, "");
                    if (recording.state !== "FILE_GENERATED" || !fileId)
                        continue;
                    const existing = await recordingJob.findOne({ organizer: workshop.recordingOrganizer, fileId }).lean();
                    if (existing) {
                        if (String(existing.workshop) !== String(workshop._id))
                            await workshopModel.updateOne({ _id: workshop._id }, { recordingDiscoveryStatus: "attention" });
                        continue;
                    }
                    await enqueueRecording(workshop.recordingOrganizer, fileId, workshop.lesson.toString(), workshop.createdBy.toString(), workshop._id.toString());
                }
            }
            catch {
                await workshopModel.updateOne({ _id: workshop._id }, { recordingDiscoveryStatus: "error" });
                console.error("Workshop recording discovery failed", workshop._id.toString());
            }
        }
    }
    finally {
        running = false;
    }
}
export function startWorkshopRecordingDiscovery() {
    void discoverWorkshopRecordings().catch(() => { });
    return setInterval(() => void discoverWorkshopRecordings().catch(() => { }), 60000);
}
