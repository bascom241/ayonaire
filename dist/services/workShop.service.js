import courseModel from "../models/course.model.js";
import lessonModel from "../models/lesson.model.js";
import enrollmentModel from "../models/enrollment.model.js";
import mongoose from "mongoose";
import feedModel from "../models/feed.model.js";
import workshopModel from "../models/workshop.model.js";
import { WorkShopStatus, } from "../types/workShop.types.js";
import { validateRequestBodyWithValues } from "../utils/validateRequestBody.js";
import { getPagination } from "../utils/getPagination.js";
import { recordingOrganizers } from "./recordingDiscovery.service.js";
import { AppError } from "../errors/AppError.js";
const computeWorkshopStatus = (startDate, endDate) => {
    const now = new Date();
    if (now < startDate)
        return WorkShopStatus.UPCOMING;
    if (now > endDate)
        return WorkShopStatus.COMPLETED;
    return WorkShopStatus.LIVE;
};
const toCreateWorkShopResponse = (workshop) => {
    const createdBy = workshop.createdBy && typeof workshop.createdBy === "object"
        ? {
            id: workshop.createdBy._id.toString(),
            name: workshop.createdBy.name,
        }
        : null;
    return {
        recordingOrganizer: workshop.recordingOrganizer,
        id: workshop._id.toString(),
        course: { id: workshop.course._id.toString(), title: workshop.course.title },
        lesson: { id: workshop.lesson._id.toString(), title: workshop.lesson.title },
        title: workshop.title,
        description: workshop.description,
        platform: {
            type: workshop.platform?.type || "",
            name: workshop.platform?.name || "",
            link: workshop.platform?.link || "",
        },
        createdBy,
        startDate: workshop.startDate.toISOString(),
        endDate: workshop.endDate.toISOString(),
        status: computeWorkshopStatus(workshop.startDate, workshop.endDate),
        createdAt: workshop.createdAt.toISOString(),
        updatedAt: workshop.updatedAt.toISOString(),
    };
};
export const createWorkShop = async (data, userId, role) => {
    validateRequestBodyWithValues(data, [
        "courseId",
        "lessonId",
        "title",
        "description",
        "platform",
        "startDate",
        "endDate",
    ]);
    const { title, description, platform, startDate, endDate, courseId, lessonId, recordingOrganizer } = data;
    if (recordingOrganizer && !recordingOrganizers().includes(recordingOrganizer.toLowerCase()))
        throw new AppError("Recording organizer is not configured", 400);
    await assertWorkshopManager(courseId, userId, role);
    if (!mongoose.isValidObjectId(lessonId) || !await lessonModel.exists({ _id: lessonId, course: courseId, isPublished: true, isLocked: false }))
        throw new AppError("Choose a published, unlocked lesson in the selected course", 400);
    if (!Number.isFinite(new Date(startDate).getTime()) || !Number.isFinite(new Date(endDate).getTime()) || new Date(endDate) <= new Date(startDate))
        throw new AppError("Invalid workshop dates", 400);
    try {
        const url = new URL(platform.link);
        if (!["http:", "https:"].includes(url.protocol))
            throw new Error();
    }
    catch {
        throw new AppError("A valid meeting link is required", 400);
    }
    const workshop = await workshopModel.create({
        course: courseId,
        lesson: lessonId,
        recordingOrganizer: recordingOrganizer?.toLowerCase(),
        title,
        description,
        platform,
        startDate,
        endDate,
        createdBy: userId,
    });
    const populatedWorkshop = await workshopModel
        .findById(workshop._id)
        .populate("createdBy", "name").populate("course", "title").populate("lesson", "title");
    return toCreateWorkShopResponse(populatedWorkshop);
};
export const getAllWorkShops = async (data, userId, role) => {
    const { page, limit, skip } = getPagination(data);
    const courseIds = await accessibleCourseIds(userId, role);
    const filter = { course: { $in: courseIds }, lesson: { $exists: true, $ne: null } };
    const [workshop, total] = await Promise.all([
        workshopModel
            .find(filter)
            .populate("createdBy", "name").populate("course", "title").populate("lesson", "title")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit),
        workshopModel.countDocuments(filter),
    ]);
    return {
        workshops: workshop.filter(w => w.course && w.lesson).map(toCreateWorkShopResponse),
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
        },
    };
};
export const getWorkShopById = async (workShopId, userId, role) => {
    const workshop = await workshopModel
        .findById(workShopId)
        .populate("createdBy", "name").populate("course", "title").populate("lesson", "title");
    if (!workshop) {
        throw new AppError("workshop not found", 404);
    }
    if (!workshop.course || !workshop.lesson || !(await accessibleCourseIds(userId, role)).some(id => id.toString() === workshop.course._id.toString()))
        throw new AppError("Workshop access denied", 403);
    return toCreateWorkShopResponse(workshop);
};
export const editWorkShop = async (data, userId, role) => {
    validateRequestBodyWithValues(data, ["workShopId"]);
    const { workShopId, title, description, platform, startDate, endDate, recordingOrganizer } = data;
    const workshop = await workshopModel.findById(workShopId);
    if (!workshop) {
        throw new AppError("workshop not found", 404);
    }
    if (!workshop.course)
        throw new AppError("Workshop has no course", 400);
    await assertWorkshopManager(workshop.course.toString(), userId, role);
    const start = new Date(startDate ?? workshop.startDate);
    const end = new Date(endDate ?? workshop.endDate);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start)
        throw new AppError("Invalid workshop dates", 400);
    if (title !== undefined) {
        workshop.title = title;
        await feedModel.findOneAndUpdate({ referenceId: workShopId, referenceModel: "WorkShop" }, { content: `New Workshop: ${title}` });
    }
    if (recordingOrganizer !== undefined) {
        if (recordingOrganizer && !recordingOrganizers().includes(recordingOrganizer.toLowerCase()))
            throw new AppError("Recording organizer is not configured", 400);
        workshop.recordingOrganizer = recordingOrganizer.toLowerCase();
        workshop.recordingDiscoveryStatus = "waiting";
    }
    if (description !== undefined)
        workshop.description = description;
    if (platform) {
        const { name, link, type } = platform;
        if (name !== undefined)
            workshop.platform.name = name;
        if (link !== undefined) {
            try {
                const url = new URL(link);
                if (!["http:", "https:"].includes(url.protocol))
                    throw new Error();
            }
            catch {
                throw new AppError("A valid meeting link is required", 400);
            }
            workshop.platform.link = link;
        }
        if (type !== undefined)
            workshop.platform.type = type;
    }
    if (startDate !== undefined)
        workshop.startDate = new Date(startDate);
    if (endDate !== undefined)
        workshop.endDate = new Date(endDate);
    await workshop.save();
    const populatedWorkshop = await workshopModel
        .findById(workshop._id)
        .populate("createdBy", "name").populate("course", "title").populate("lesson", "title");
    return toCreateWorkShopResponse(populatedWorkshop);
};
export const deleteWorkShop = async (data, userId, role) => {
    validateRequestBodyWithValues(data, ["workShopId"]);
    const { workShopId } = data;
    const workshop = await workshopModel.findById(workShopId);
    if (!workshop) {
        throw new AppError("workshop not found", 404);
    }
    if (!workshop.course)
        throw new AppError("Workshop has no course", 400);
    await assertWorkshopManager(workshop.course.toString(), userId, role);
    await workshopModel.findByIdAndDelete(workShopId);
    await feedModel.deleteMany({
        referenceId: workShopId,
        referenceModel: "WorkShop",
    });
    return "Workshop deleted successfully";
};
export async function accessibleCourseIds(userId, role) {
    if (role === "admin")
        return courseModel.find().distinct("_id");
    if (role === "instructor")
        return courseModel.find({ instructor: userId }).distinct("_id");
    return enrollmentModel.find({ student: userId, status: { $ne: "cancelled" } }).distinct("course");
}
export async function assertWorkshopManager(courseId, userId, role) {
    if (!mongoose.isValidObjectId(courseId))
        throw new AppError("Invalid course", 400);
    const course = await courseModel.findById(courseId);
    if (!course)
        throw new AppError("Course not found", 404);
    if (role !== "admin" && (role !== "instructor" || course.instructor?.toString() !== userId))
        throw new AppError("You are not assigned to this course", 403);
    return course;
}
