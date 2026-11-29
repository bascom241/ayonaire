import { AppError } from "../errors/AppError.js";
import notificationModel from "../models/notification.model.js";
import userModel from "../models/user.model.js";
import courseModel from "../models/course.model.js";
import cohortModel from "../models/cohort.model.js";
import { UserRole } from "../types/user.types.js";
import { NotificationRecipientType, NotificationStatus, } from "../types/notification.types.js";
import { getPagination } from "../utils/getPagination.js";
import { validateRequestBodyWithValues } from "../utils/validateRequestBody.js";
import { sendBulkNotificationEmail } from "../config/mail.js";
import notificationInboxModel from "../models/notificationInbox.model.js";
import { io } from "../server.js";
import { Types } from "mongoose";
const resolveRecipientEmails = async (recipientType, recipients, courseId, cohortId) => {
    if (cohortId) {
        const cohort = await cohortModel.findById(cohortId).populate("students", "email");
        return cohort?.students?.map((s) => s.email) || [];
    }
    if (courseId) {
        const course = await courseModel.findById(courseId).populate("students", "email");
        return course?.students?.map((s) => s.email) || [];
    }
    if (recipientType === NotificationRecipientType.SPECIFIC_USERS) {
        if (!recipients?.length)
            return [];
        const users = await userModel.find({ _id: { $in: recipients } }, "email");
        return users.map((u) => u.email);
    }
    if (recipientType === NotificationRecipientType.STUDENTS) {
        const users = await userModel.find({ role: UserRole.USER }, "email");
        return users.map((u) => u.email);
    }
    if (recipientType === NotificationRecipientType.INSTRUCTORS) {
        const users = await userModel.find({ role: UserRole.INSTRUCTOR }, "email");
        return users.map((u) => u.email);
    }
    // ALL
    const users = await userModel.find({}, "email");
    return users.map((u) => u.email);
};
export const createNotification = async (userId, data) => {
    validateRequestBodyWithValues(data, [
        "name",
        "message",
    ]);
    if (data.recipientType === NotificationRecipientType.SPECIFIC_USERS && !data.recipients?.length) {
        throw new AppError("select at least one recipient", 400);
    }
    const status = data.status ||
        (data.sendOption === "schedule" ? "scheduled" : "draft");
    const notification = await notificationModel.create({
        name: data.name,
        message: data.message,
        type: data.type,
        recipientType: data.recipientType,
        recipients: data.recipients,
        course: data.course,
        cohort: data.cohort,
        channel: data.channel,
        sendOption: data.sendOption,
        scheduledAt: data.scheduledAt,
        isRecurringTemplate: data.isRecurringTemplate,
        status,
        createdBy: userId,
    });
    if ((data.sendOption === "now" && data.status !== "draft") || data.status === "sent") {
        return sendNotificationNow(notification._id.toString());
    }
    return notification;
};
export const sendNotificationNow = async (notificationId) => {
    const notification = await notificationModel.findById(notificationId);
    if (!notification) {
        throw new AppError("notification not found", 404);
    }
    if (notification.status === NotificationStatus.SENT)
        return notification;
    let successCount = 0;
    let failedCount = 0;
    if (notification.channel === "email" ||
        notification.channel === "both" ||
        notification.type === "email" ||
        notification.type === "both") {
        const emails = await resolveRecipientEmails(notification.recipientType, notification.recipients?.map((r) => r.toString()), notification.course?.toString(), notification.cohort?.toString());
        const result = await sendBulkNotificationEmail(emails, notification.name, notification.message);
        successCount = result.success;
        failedCount = result.failed;
    }
    if (notification.channel === "in-app" || notification.channel === "both") {
        let recipientIds;
        if (notification.cohort) {
            const cohort = await cohortModel.findById(notification.cohort).select("students");
            recipientIds = (cohort?.students ?? []).map((id) => id.toString());
        }
        else if (notification.course) {
            const course = await courseModel.findById(notification.course).select("students");
            recipientIds = (course?.students ?? []).map((id) => id.toString());
        }
        else {
            const filter = {};
            if (notification.recipientType === NotificationRecipientType.SPECIFIC_USERS)
                filter._id = { $in: notification.recipients };
            if (notification.recipientType === NotificationRecipientType.STUDENTS)
                filter.role = UserRole.USER;
            if (notification.recipientType === NotificationRecipientType.INSTRUCTORS)
                filter.role = UserRole.INSTRUCTOR;
            recipientIds = (await userModel.find(filter).select("_id")).map((user) => user._id.toString());
        }
        recipientIds = [...new Set(recipientIds)];
        if (recipientIds.length) {
            await notificationInboxModel.bulkWrite(recipientIds.map((id) => {
                const recipient = new Types.ObjectId(id);
                return { updateOne: { filter: { recipient, notification: notification._id }, update: { $setOnInsert: { recipient, notification: notification._id, name: notification.name, message: notification.message } }, upsert: true } };
            }));
            for (const id of recipientIds)
                io.to(`user:${id}`).emit("notification:new");
        }
        if (notification.channel === "in-app")
            successCount = recipientIds.length;
    }
    notification.status = NotificationStatus.SENT;
    notification.sentAt = new Date();
    notification.stats = { successCount, failedCount };
    await notification.save();
    return notification;
};
export const listNotifications = async (query) => {
    const { page, limit, skip } = getPagination(query);
    const filter = {};
    if (query.type)
        filter.type = query.type;
    if (query.status)
        filter.status = query.status;
    if (query.channel)
        filter.channel = query.channel;
    if (query.isRecurringTemplate !== undefined)
        filter.isRecurringTemplate = query.isRecurringTemplate === "true";
    const [notifications, total] = await Promise.all([
        notificationModel
            .find(filter)
            .populate("course", "title")
            .populate("cohort", "name")
            .skip(skip)
            .limit(limit)
            .sort({ createdAt: -1 }),
        notificationModel.countDocuments(filter),
    ]);
    return {
        notifications,
        pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
};
export const getNotificationById = async (id) => {
    const notification = await notificationModel.findById(id);
    if (!notification) {
        throw new AppError("notification not found", 404);
    }
    return notification;
};
export const updateNotification = async (id, data) => {
    const notification = await notificationModel.findById(id);
    if (!notification) {
        throw new AppError("notification not found", 404);
    }
    if (notification.status === NotificationStatus.SENT) {
        throw new AppError("cannot edit a notification that has already been sent", 400);
    }
    if (data.name !== undefined)
        notification.name = data.name;
    if (data.message !== undefined)
        notification.message = data.message;
    if (data.status !== undefined)
        notification.status = data.status;
    if (data.scheduledAt !== undefined)
        notification.scheduledAt = data.scheduledAt;
    await notification.save();
    return notification;
};
export const deleteNotification = async (id) => {
    const notification = await notificationModel.findByIdAndDelete(id);
    if (!notification) {
        throw new AppError("notification not found", 404);
    }
};
