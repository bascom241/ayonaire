import express from "express";
const router = express.Router();
import { authorize, restrictTo } from "../middlewares/auth.middleware.js";
import notificationInboxModel from "../models/notificationInbox.model.js";
import { create, getAll, getSingle, update, remove, send, } from "../controllers/notification.controller.js";
router.get("/inbox/me", authorize, async (req, res, next) => {
    try {
        const [items, unreadCount] = await Promise.all([
            notificationInboxModel.find({ recipient: req.user.id }).sort({ createdAt: -1 }).limit(100).lean(),
            notificationInboxModel.countDocuments({ recipient: req.user.id, readAt: null }),
        ]);
        res.json({ success: true, data: { items, unreadCount } });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/inbox/read", authorize, async (req, res, next) => {
    try {
        await notificationInboxModel.updateMany({ recipient: req.user.id, readAt: null }, { $set: { readAt: new Date() } });
        res.json({ success: true });
    }
    catch (error) {
        next(error);
    }
});
router.patch("/inbox/:id/read", authorize, async (req, res, next) => {
    try {
        const item = await notificationInboxModel.findOneAndUpdate({ _id: req.params.id, recipient: req.user.id }, { $set: { readAt: new Date() } }, { new: true });
        if (!item)
            return res.status(404).json({ success: false, message: "Notification not found" });
        return res.json({ success: true, data: item });
    }
    catch (error) {
        next(error);
    }
});
router.post("/", authorize, restrictTo("admin", "instructor"), create);
router.get("/", authorize, restrictTo("admin", "instructor"), getAll);
router.get("/:notificationId", authorize, restrictTo("admin", "instructor"), getSingle);
router.put("/:notificationId", authorize, restrictTo("admin", "instructor"), update);
router.delete("/:notificationId", authorize, restrictTo("admin", "instructor"), remove);
router.post("/:notificationId/send", authorize, restrictTo("admin", "instructor"), send);
export default router;
