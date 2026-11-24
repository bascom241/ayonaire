# Class recording integration

This integration discovers MP4 files accessible to configured Google Workspace organizers, lets an administrator select a lesson, streams the selected file to Bunny Stream, and attaches the video after encoding completes. It does not change or move the source file. The administrator must verify the recording and lesson: the list can include other MP4 files in the organizer's Drive, and filenames are not proof of the meeting or audience.

## Google Workspace setup

1. Enable the Google Drive API in a Google Cloud project. Create a service account with domain-wide delegation, and authorize its client ID in the Workspace Admin console for `https://www.googleapis.com/auth/drive.readonly`. This gives the service account broad read access to the impersonated accounts; have a Workspace administrator approve and manage that access.
2. Configure the organizer email allowlist. Only Workspace users on this list can be impersonated. Their Meet recordings remain in the organizers' own Google Meet folders; no shared folder or public Drive links are needed. Organizers must use Workspace accounts covered by the delegation and have permission to record.
3. Set the backend environment variables below using the hosting provider's secret manager. Do not commit the private key or paste it into a client application.

```
GOOGLE_SERVICE_ACCOUNT_EMAIL=service-account@example.iam.gserviceaccount.com
GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY=<private key, with newlines or literal \\n>
GOOGLE_RECORDING_ORGANIZERS=organizer1@example.com,organizer2@example.com
```

## Bunny Stream setup

Create a Stream library and enable **Embedded view token authentication** in its security settings. Set allowed embed domains to the LMS domains, block direct access as appropriate, and disable exposure of original files. The token security key is distinct from the Stream library API key. The backend requires both and must not expose either to the browser.

```
BUNNY_STREAM_LIBRARY_ID=<numeric library id>
BUNNY_STREAM_API_KEY=<stream library api key>
BUNNY_EMBED_TOKEN_KEY=<embedded view token security key>
```

Deploy the backend and frontend. In the admin dashboard, open Workshops → Publish class recordings. Select an organizer, choose the correct lesson, and publish the correct MP4. Jobs show queued, uploading, processing, published, or failed. A published recording is attached to the lesson; the lesson must still be published and unlocked for students to see it. If a lesson has several videos, students can select one in the lesson player.

The worker runs in the backend server process and requires a continuously running instance and MongoDB. Jobs are persisted; expired leases allow another worker to resume. Uploads use Bunny's direct HTTP upload, not resumable TUS: a failed transfer must restart from the beginning, which can be costly or slow for long recordings. If an upload was interrupted while Bunny was creating a video, an unused video can remain in the Bunny library. Failed encoding can also leave an unused Bunny video. Review and remove those manually if necessary.

This integration has not been validated against your Google Workspace or Bunny accounts until the credentials and security settings are configured and an end-to-end test succeeds. Signed embed URLs expire after six hours; refreshing course content issues a new URL. Domain restrictions and token authentication do not replace the LMS enrollment checks or DRM. Configure DRM separately if required.
