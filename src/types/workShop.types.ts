export enum WorkShopStatus {
  LIVE = "live",
  UPCOMING = "upcoming",
  COMPLETED = "completed",
}

export interface CreateWorkShopRequest {
  recordingOrganizer?: string;
  courseId: string;
  lessonId: string;
  title: string;
  description: string;
  platform: {
    name: string;
    link: string;
    type: string;
  };
  status: string;
  startDate: string;
  endDate: string;
}

export interface CreateWorkShopResponse {
  recordingOrganizer?: string;
  course: { id: string; title: string };
  lesson: { id: string; title: string };
  id: string;
  title: string;
  description: string;
  platform: {
    name: string;
    link: string;
    type: string;
  };
  status: string;
  createdBy?: {
    id: string;
    name: string;
  } | null;
  startDate: string;
  endDate: string;
  createdAt: string;
  updatedAt: string;
}

export enum PlatformName {
  ZOOM = "zoom",
  GOOGLE_MEET = "googleMeet",
  TEAMS = "team",
  IN_PERSON = "inPerson",
  OTHER = "other",
}

export interface GetAllWorkShopsResponse {
  workshops: CreateWorkShopResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface EditWorkShopRequest {
  recordingOrganizer?: string;
  workShopId: string;
  title: string;
  description: string;
  platform: {
    name: string;
    link: string;
    type: string;
  };
  status: string;
  startDate: string;
  endDate: string;
}

export interface DeleteWorkShopRequest {
  workShopId: string;
}
