# SYNORA 3.0

A local-first personal productivity and study assistant starter project for Windows + Node.js.

## Included modules

- Owner and Viewer password sign-in with separate workspaces
- Dashboard and quick navigation
- Tasks with due dates, optional due-time reminders, priority and completion; dated tasks become daily checklist items from today through the deadline (up to 365 days)
- Smart notes
- Study planner with per-account CGPA targets, academic goals, and start/end times for sessions
- File upload tagged by subject and resource type (Study Material, PYQs or Labs), folder selection, download and delete
- Text extraction for PDF, PPTX, TXT, MD and CSV
- Encouragement cards with reason-specific support for sadness and study concerns
- Expense tracker with date and time (manual entries; not connected to bank accounts)
- Basic analytics
- Custom Focus Rooms with reusable presets, custom focus and break durations, optional browser-generated ambient sound, completion notifications and detailed session history
- Daily briefing
- JSON data backup and restore

## Requirements

- Node.js 18 or newer
- npm
- A modern browser (Chrome or Edge recommended)

## Setup on Windows

1. Extract the `SYNORA_3_0.zip` file.
2. The app offers six light color themes; choose one when asked or change it in Settings.
   The provided brand poster is used for the sign-in/sidebar wordmark (`public/synora-logo.png`) and browser icon (`public/synora-icon.png`).
3. Open the extracted `SYNORA_3_0` folder in VS Code.
4. Open **Terminal → New Terminal**.
5. Run:

   ```powershell
   npm.cmd install
   ```

6. Copy `.env.example` and rename the copy to `.env`.
7. For local use, no sign-in password is required: the welcome page's **Enter SYNORA** button opens the shared Owner workspace. Do not expose this passwordless mode beyond a trusted private network. Production hosting requires a strong random `JWT_SECRET` and a private `OWNER_PASSWORD` of at least 12 characters.
8. Start the app:

   ```powershell
   npm.cmd start
   ```

9. Open this address in Chrome:

   `http://localhost:3000`

10. Press **Enter SYNORA** on the welcome page. All devices using the local app share the Owner workspace.

To stop the server, click the terminal and press `Ctrl + C`.

## Data locations

- `data/store.json` stores account data and records scoped to each account, including active app time.
- `uploads/<user-id>/` stores that account's uploaded files separately from other users' files.
- These folders are created automatically when the server runs.
- The dashboard counts active time only while the signed-in app is visible and focused; each account has its own total.
- For a host with persistent storage, set `SYNORA_DATA_DIR` and `SYNORA_UPLOAD_DIR` to paths on its persistent disk. Leave them blank to use the local `data/` and `uploads/` folders.

Keep backups of both `data` and `uploads`. The in-app JSON backup includes tasks, notes, study plans, expenses, settings (including saved Focus Rooms), focus history and active app time, but not file attachments or account passwords.

## Render deployment preparation

- `render.yaml` defines a Node web service and a 1 GB persistent disk for the data store and uploaded files. Render requires a paid service plan for persistent disks; check Render's current pricing before creating the service.
- The Blueprint generates `JWT_SECRET` and prompts you to enter `OWNER_PASSWORD` privately in Render. Use a new Owner password of at least 12 characters; do not reuse a password previously shared in chat.
- The project must be pushed to a Git provider that Render can access before you can create the Blueprint. `.env`, `data/` and `uploads/` are excluded by `.gitignore`; never add secrets or private data to the repository.
- Deploying does not copy your local records, Viewer accounts, or uploaded files. The hosted app starts with a new store unless you arrange a secure migration. Keep the local copy until you have confirmed the hosted data and backups.
- After deployment, open the Render service URL in your phone's browser. The service remains available while your computer is off.
- This configuration does not make the app security-audited or ready for public sharing. Follow the public-use limitations below before exposing the service.

## Owner and Viewer access

- On the first start after this update, the existing account ID becomes the Owner workspace, preserving its records, uploaded files and activity. Any existing Viewer workspaces are retained in storage.
- In local development, sign-in is skipped and every device that can reach the server uses the same Owner workspace with full Owner permissions. Viewer workspaces are not selectable in this mode.
- The Owner can set an email sign-in ID in Settings and continues to use the Owner password configured by the server.
- Viewers can create their own accounts with an email address and a password of at least 12 characters. Each Viewer has a separate workspace; email ownership is not verified.
- Each account is asked to choose a Powder Blue, Sage, Mint, Lavender, Teal or Turquoise theme on first sign-in. Theme choices are saved per account and can be changed in Settings.
- The Owner can still create Viewer accounts or reset Viewer passwords in Settings.
- Viewers can add tasks, notes, study sessions, expenses, focus sessions and files in their own workspace, set their own monthly budget plan, and delete their own Finance expense entries. They cannot edit or delete other existing records, change general settings, delete files or restore backups.
- Passwords are stored as salted hashes for Viewer accounts. Keep the Owner password private; store it only in `.env` locally or the host's secret-variable settings.
- To revoke a Viewer’s existing login, reset their password in Settings; this also signs out their active sessions.

## Important limitations

This is a learning / local-development starter, not an audited production service.

- Passwordless local access grants Owner permissions to every device that can reach the server. Keep it on a trusted private network; anyone who reaches it can view, edit or delete the shared workspace.
- Data is stored on the computer/server running Node.js. It is not cloud-hosted or automatically synced across devices.
- Viewer self-registration is open to anyone with the app link. Email addresses are sign-in IDs only; no verification or password-reset emails are sent.
- File uploads are limited to 25 MB each and 40 files per upload request.
- Folder upload stores the selected files individually; it does not preserve the original folder hierarchy.
- Text extraction works for PDF, PPTX, TXT, MD and CSV. Scanned PDFs may need OCR, which is not included.
- Task reminders are checked while SYNORA is open. They use browser notifications when permitted and otherwise show an in-app alert; they do not run while the app/browser is closed.
- A task with a deadline creates one daily checklist item for each calendar day, including today and the deadline. Tasks without a deadline stay as a single item.
- Expense tracking is manual and does not connect to bank accounts.
- Notifications are limited to browser notifications while the app is open.
- This starter is not security-audited for public internet use. Before sharing it publicly, arrange HTTPS, persistent storage, reliable backups, file scanning, monitoring, and an independent security review. Do not expose it directly to the public internet as-is.
