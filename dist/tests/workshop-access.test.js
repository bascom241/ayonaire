import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ course: vi.fn(), enrollmentFind: vi.fn(), courseFind: vi.fn(), lessonExists: vi.fn(), create: vi.fn() }));
vi.mock("../models/course.model.js", () => ({ default: { findById: mocks.course, find: mocks.courseFind } }));
vi.mock("../models/enrollment.model.js", () => ({ default: { find: mocks.enrollmentFind } }));
vi.mock("../models/lesson.model.js", () => ({ default: { exists: mocks.lessonExists } }));
vi.mock("../models/workshop.model.js", () => ({ default: { create: mocks.create } }));
import { accessibleCourseIds, assertWorkshopManager, createWorkShop } from "../services/workShop.service.js";
const courseId = "507f1f77bcf86cd799439011";
const lessonId = "507f1f77bcf86cd799439012";
describe("workshop course access", () => {
    beforeEach(() => vi.clearAllMocks());
    it("limits student courses to non-cancelled enrollments", async () => {
        const distinct = vi.fn().mockResolvedValue([courseId]);
        mocks.enrollmentFind.mockReturnValue({ distinct });
        expect(await accessibleCourseIds("student", "student")).toEqual([courseId]);
        expect(mocks.enrollmentFind).toHaveBeenCalledWith({ student: "student", status: { $ne: "cancelled" } });
    });
    it("rejects an instructor not assigned to the course", async () => {
        mocks.course.mockResolvedValue({ instructor: "other" });
        await expect(assertWorkshopManager(courseId, "teacher", "instructor")).rejects.toThrow("not assigned");
    });
    it("rejects a lesson outside the selected course", async () => {
        mocks.course.mockResolvedValue({ instructor: "teacher" });
        mocks.lessonExists.mockResolvedValue(false);
        await expect(createWorkShop({ courseId, lessonId, title: "Class", description: "Lesson", platform: { name: "Meet", link: "https://example.com", type: "googleMeet" }, startDate: "2026-12-01T10:00:00Z", endDate: "2026-12-01T11:00:00Z", status: "upcoming" }, "teacher", "instructor")).rejects.toThrow("published, unlocked lesson");
        expect(mocks.create).not.toHaveBeenCalled();
    });
});
