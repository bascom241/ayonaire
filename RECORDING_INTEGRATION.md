# Google Drive to Bunny Stream

An administrator selects a downloadable Google Drive MP4 and a destination lesson. The backend uploads the file to Bunny Stream and attaches it after encoding finishes. The Drive list may include unrelated MP4 files, so verify the recording and destination.

## Google setup

Enable the Google Drive API and configure domain-wide delegation for a service account with the `https://www.googleapis.com/auth/drive.readonly` scope. Configure `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (PEM, escaped newlines accepted), and `GOOGLE_RECORDING_ORGANIZERS` (comma-separated Workspace emails). The Workspace administrator must authorize impersonation of the listed organizers.

## Bunny Stream setup

Create a Bunny Stream video library and set these backend environment values:

```text
BUNNY_STREAM_LIBRARY_ID=<numeric video library ID>
BUNNY_STREAM_API_KEY=<video library API key with write access>
BUNNY_EMBED_TOKEN_KEY=<library embed token authentication security key>
```

Find the library ID and API key in the video library's API settings. Enable embed/player token authentication in the library security settings and use its token security key. Disable IP verification unless the application is updated to include the viewer IP in the signature. Store secrets in the hosting secret manager and restart the backend. Signed embed links expire after six hours; refresh the course to obtain a new link.

## Operation and limitations

The worker streams each recording from Drive to Bunny and polls until encoding finishes. Failed jobs can be retried by an administrator; an interrupted upload restarts. Test a real upload and playback with your credentials before production. A failure between Bunny creating a video and saving its ID may leave an orphaned video in the library. Removing a recording from a lesson does not delete it from Bunny.
