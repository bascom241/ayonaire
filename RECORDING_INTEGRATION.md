# Google Drive to Cloudflare R2

An administrator selects a downloadable Google Drive MP4 and its destination lesson. The backend uploads it to a private R2 bucket and attaches it when the upload completes. The Drive list may include unrelated MP4 files, so verify the recording and destination. Meeting creation, automatic matching, Zoom events, notifications and automatic retries are not implemented.

## Google setup

Enable the Google Drive API and configure domain-wide delegation for a service account with the `https://www.googleapis.com/auth/drive.readonly` scope. Configure `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (PEM, escaped newlines accepted), and `GOOGLE_RECORDING_ORGANIZERS` (comma-separated Workspace emails). The Workspace administrator must authorize impersonation of the listed organizers.

## R2 setup

Create a private R2 Standard bucket. Create an R2 API token with Object Read & Write access scoped to that bucket and save its **Access Key ID** and **Secret Access Key**. The ordinary Cloudflare API token and Stream signing keys are not used for R2. Set these backend secrets:

```text
CLOUDFLARE_ACCOUNT_ID=<account id>
CLOUDFLARE_R2_BUCKET=<bucket name>
CLOUDFLARE_R2_ACCESS_KEY_ID=<r2 access key id>
CLOUDFLARE_R2_SECRET_ACCESS_KEY=<r2 secret access key>
```

Keep the bucket private and configure its CORS policy for the LMS frontend origin, GET and HEAD methods, and the Range header. Example (replace the origin):

```json
[{ "AllowedOrigins": ["https://lms.example.com"], "AllowedMethods": ["GET", "HEAD"], "AllowedHeaders": ["Range"], "ExposeHeaders": ["Accept-Ranges", "Content-Range", "Content-Length", "ETag"], "MaxAgeSeconds": 3600 }]
```

Use the actual local development origin in a separate rule if needed. Set credentials in your hosting secret manager; do not commit or share them. Restart the backend after updating configuration.

## Operation and limitations

The MongoDB-backed worker runs inside the backend process on Node.js 20 or newer. It streams the MP4 to R2 using multipart upload and checks its size before publishing. A failed upload must be retried by an administrator and starts over; interrupted multipart uploads may require lifecycle cleanup. R2 does not transcode video or create adaptive streams: browser playback depends on the source codec and file layout. The lesson player uses a six-hour presigned URL; anyone with it can download or share the file until it expires. Refresh the course for a new link. Test with real credentials and a long recording before production.

Previously published Bunny and Cloudflare Stream videos continue to need their original provider configuration. Existing incomplete jobs containing provider video IDs are stopped for manual review; they are not migrated automatically. R2 recordings remain in R2 when removed from a lesson and must be managed separately.
