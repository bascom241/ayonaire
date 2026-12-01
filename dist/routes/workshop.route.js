import express from "express";
import { restrictTo, authorize } from "../middlewares/auth.middleware.js";
import { create, get, getOne, edit, remove, } from "../controllers/workshop.controller.js";
import courseModel from "../models/course.model.js";
import lessonModel from "../models/lesson.model.js";
import workshopModel from "../models/workshop.model.js";
import { accessibleCourseIds, assertWorkshopManager } from "../services/workShop.service.js";
import { uploadVideo } from "../services/lesson.service.js";
import { upload } from "../middlewares/multer.js";
import { AppError } from "../errors/AppError.js";
import { recordingOrganizers } from "../services/recordingDiscovery.service.js";
const router = express.Router();
router.use(authorize);
router.get("/recording-organizers", restrictTo("admin", "instructor"), (_req, res) => { res.json({ success: true, data: recordingOrganizers() }); });
router.get("/courses", restrictTo("admin", "instructor"), async (req, res, next) => {
    try {
        const ids = await accessibleCourseIds(req.user.id, req.user.role);
        res.json({ success: true, data: await courseModel.find({ _id: { $in: ids } }).select("title").sort({ title: 1 }).lean() });
    }
    catch (error) {
        next(error);
    }
});
router.get("/courses/:courseId/lessons", restrictTo("admin", "instructor"), async (req, res, next) => {
    try {
        await assertWorkshopManager(String(req.params.courseId), req.user.id, req.user.role);
        res.json({ success: true, data: await lessonModel.find({ course: req.params.courseId, isPublished: true, isLocked: false }).select("title module order").populate("module", "title").sort({ order: 1 }).lean() });
    }
    catch (error) {
        next(error);
    }
});
router.post("/:id/recording", restrictTo("admin", "instructor"), upload.single("video"), async (req, res, next) => {
    try {
        const workshop = await workshopModel.findById(req.params.id);
        if (!workshop || !workshop.course || !workshop.lesson)
            throw new AppError("Workshop not found", 404);
        await assertWorkshopManager(workshop.course.toString(), req.user.id, req.user.role);
        if (new Date() <= workshop.endDate)
            throw new AppError("The workshop must be completed first", 400);
        if (!await lessonModel.exists({ _id: workshop.lesson, course: workshop.course }))
            throw new AppError("Lesson no longer belongs to this course", 400);
        if (!req.file || !req.file.mimetype.startsWith("video/"))
            throw new AppError("A video file is required", 400);
        const data = await uploadVideo(workshop.lesson.toString(), { videos: [{ title: workshop.title, workshop: workshop._id.toString(), buffer: req.file.buffer, mimetype: req.file.mimetype, originalname: req.file.originalname }] });
        res.json({ success: true, data });
    }
    catch (error) {
        next(error);
    }
});
router.post("/", authorize, restrictTo("admin", "instructor"), create);
router.get("/", get);
router.get("/:id", getOne);
router.put("/:id", authorize, restrictTo("admin", "instructor"), edit);
router.delete("/:id", authorize, restrictTo("admin", "instructor"), remove);
export default router;
