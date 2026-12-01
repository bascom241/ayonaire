import axios from "axios";
import jwt from "jsonwebtoken";
import { AppError } from "../errors/AppError.js";

// Only these explicitly configured Workspace users can be impersonated.
export function recordingOrganizers(): string[] {
  return (process.env.GOOGLE_RECORDING_ORGANIZERS ?? "").split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
}

export async function organizerDriveToken(organizer: string, meet = false): Promise<string> {
  if (!recordingOrganizers().includes(organizer.toLowerCase())) throw new AppError("Organizer is not configured", 400);
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!email || !key) throw new AppError("Google recording access is not configured", 503);
  const assertion = jwt.sign({ scope: meet ? "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/meetings.space.readonly" : "https://www.googleapis.com/auth/drive.readonly" }, key, {
    algorithm: "RS256", issuer: email, subject: organizer, audience: "https://oauth2.googleapis.com/token", expiresIn: "1h",
  });
  const result = await axios.post<{ access_token: string }>("https://oauth2.googleapis.com/token", new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(), { headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 15000 });
  return result.data.access_token;
}

export async function listOrganizerRecordings(organizer: string, pageToken?: string) {
  const token = await organizerDriveToken(organizer);
  const response = await axios.get("https://www.googleapis.com/drive/v3/files", {
    headers: { Authorization: `Bearer ${token}` }, timeout: 15000,
    params: { q: "trashed = false and mimeType = 'video/mp4'", fields: "nextPageToken,files(id,name,createdTime,size,capabilities(canDownload))", orderBy: "createdTime desc", pageSize: 100, pageToken },
  });
  return response.data as { files: { id: string; name: string; createdTime: string; size?: string; capabilities?: { canDownload?: boolean } }[]; nextPageToken?: string };
}
