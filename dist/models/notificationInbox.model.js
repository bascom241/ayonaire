import mongoose, { Schema } from "mongoose";
const schema = new Schema({
    recipient: { type: Schema.Types.ObjectId, ref: "User", required: true },
    notification: { type: Schema.Types.ObjectId, ref: "Notification", required: true },
    name: { type: String, required: true },
    message: { type: String, required: true },
    readAt: { type: Date, default: null },
}, { timestamps: true });
schema.index({ recipient: 1, notification: 1 }, { unique: true });
schema.index({ recipient: 1, createdAt: -1 });
export default mongoose.model("NotificationInbox", schema);
