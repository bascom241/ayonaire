import mongoose, { Schema } from "mongoose";
const schema = new Schema({
    workshop: { type: Schema.Types.ObjectId, ref: "WorkShop", index: true },
    organizer: { type: String, required: true },
    fileId: { type: String, required: true },
    fileName: { type: String, required: true },
    size: { type: Number, required: true },
    lesson: { type: Schema.Types.ObjectId, ref: "Lesson", required: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: ["queued", "uploading", "processing", "published", "failed"], default: "queued" },
    bunnyId: String,
    uploadUrl: { type: String, select: false },
    failedFrom: { type: String, enum: ["queued", "uploading", "processing"] },
    error: String,
    leaseToken: String,
    leaseUntil: Date,
}, { timestamps: true });
schema.index({ organizer: 1, fileId: 1 }, { unique: true });
schema.index({ status: 1, leaseUntil: 1 });
export default mongoose.model("RecordingJob", schema);
