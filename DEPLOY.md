# Production deployment (Render)

## Required domains and environment

Map `app.example.com` to the static `fluxline-app` service and `api.example.com` to `fluxline-api`, under the same registrable domain. Set the frontend service's `VITE_API_URL` to `https://api.example.com`. Set `VITE_WS_URL` to `wss://api.example.com` (the frontend also derives this from `VITE_API_URL` if it is omitted). Set the API's `FRONTEND_URL` to `https://app.example.com`, `ALLOWED_ORIGINS` to exactly `https://app.example.com`, `GOOGLE_CALLBACK_URL` to `https://api.example.com/auth/google/callback`, and `GITHUB_CALLBACK_URL` to `https://api.example.com/auth/github/callback`. Register those exact callback URLs in Google Cloud Console and GitHub OAuth App settings. Browser sessions use host-only API cookies (`HttpOnly`, `Secure`, `SameSite=Lax`); frontend requests include credentials.

Render's API service runs a single Uvicorn worker and mounts `/var/data` as a persistent disk. Keep one API instance while SQLite, migration locks, and any future scheduler state are process or disk local. Do not enable horizontal scaling until those components use a shared database/queue and distributed locking.

Set the Render API environment variables `ENVIRONMENT=production`, `ALLOW_PUBLIC_SIGNUP=false`, `JWT_SECRET_KEY` (Render generates this from the Blueprint), `FRONTEND_URL`, `ALLOWED_ORIGINS`, `GOOGLE_CALLBACK_URL`, `GITHUB_CALLBACK_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, and `GITHUB_CLIENT_SECRET`. Add the frontend variables `VITE_API_URL` and `VITE_WS_URL` as above. Render's `sync: false` entries are intentionally set in its dashboard and contain no real credentials or domains in this repository.

For off-host backups, set `BACKUP_S3_BUCKET` and `BACKUP_S3_REGION`; for S3-compatible providers also set `BACKUP_S3_ENDPOINT_URL`. Provide `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (or the provider's supported credential mechanism), and optionally `BACKUP_S3_PREFIX`, `BACKUP_S3_SSE=AES256` or `aws:kms`, `BACKUP_S3_KMS_KEY_ID`, and `BACKUP_S3_INTERVAL_HOURS` (default 24). The storage bucket must have server-side encryption and lifecycle retention configured. The application exports a consistent SQLite snapshot and the contents of `BACKUP_DIR`. Failed uploads are logged and retried on the next interval; configure service log alerts for `Off-site backup failed` and periodically perform a restore drill.

The first administrator is created once through an operator shell, not a default password or public registration:

```powershell
python -m backend.bootstrap_admin
```

Run that exact command in an authenticated shell for the `fluxline-api` service, where `/var/data/fluxline.db` is mounted. It prompts for the email and password without placing the password in shell history and refuses to run if any user already exists. `ALLOW_PUBLIC_SIGNUP` can be enabled temporarily if open registration is intended; signup is limited to five attempts per source IP per 15 minutes. OAuth account creation follows the same flag, while existing OAuth users can still sign in.

## Post-deploy smoke checks

Replace the placeholders with the domains configured above:

```powershell
curl.exe -i https://api.example.com/health
curl.exe -i https://api.example.com/auth/providers
curl.exe -i -c .\fluxline-cookies.txt https://api.example.com/auth/github
curl.exe -i -X POST https://api.example.com/auth/register -H "Content-Type: application/json" -d '{"email":"signup-check@example.invalid","password":"not-a-real-password"}'
```

Expect health to return `200`, configured providers to report their status, GitHub initiation to return a redirect to GitHub when configured, and public registration to return `403` while `ALLOW_PUBLIC_SIGNUP=false`. For a password cookie-login check, first obtain a CSRF token and then submit the form. Replace the sample email/password with an existing test account; do not place a production password in shell history:

```powershell
$csrf = (curl.exe -s -c .\fluxline-cookies.txt https://api.example.com/auth/csrf | ConvertFrom-Json).csrf_token
curl.exe -i -b .\fluxline-cookies.txt -c .\fluxline-cookies.txt -H "Origin: https://app.example.com" -H "X-CSRF-Token: $csrf" -H "Content-Type: application/x-www-form-urlencoded" --data-urlencode "username=YOUR_TEST_EMAIL" --data-urlencode "password=YOUR_TEST_PASSWORD" https://api.example.com/auth/login
```

Inspect `Set-Cookie` for `HttpOnly`, `Secure`, and `SameSite=Lax`. In a browser, open `https://app.example.com/login`, click GitHub, complete sign-in with an existing GitHub-linked account, and confirm the browser returns to the app. Registering callback URLs in the provider consoles is required for completion. If the first OAuth account must be created, temporarily enable `ALLOW_PUBLIC_SIGNUP`, create it, and then set the flag back to `false`.

Verify a completed off-site backup by listing and downloading its object using the provider CLI. With AWS CLI, the shape is:

```powershell
aws s3 ls s3://YOUR_BUCKET/YOUR_PREFIX/
aws s3 cp s3://YOUR_BUCKET/YOUR_PREFIX/YYYYMMDDTHHMMSSZ/fluxline-backup.zip .\fluxline-backup.zip
python -c "from backend.services.offsite_backup import restore_backup_archive; print(restore_backup_archive('fluxline-backup.zip', 'restore-drill'))"
```

Ensure `restore-drill` does not already exist because the helper creates a new destination. Confirm the restore command prints the restored database path, inspect its tables and `PRAGMA integrity_check`, and verify the extracted artifacts before considering backup recovery ready.

## Backup restore drill

Download one dated object from the configured bucket to a secure recovery host. For example, with AWS CLI and a compatible endpoint if required:

```powershell
aws s3 cp s3://YOUR_BUCKET/YOUR_PREFIX/YYYYMMDDTHHMMSSZ/fluxline-backup.zip .\fluxline-backup.zip
```

Verify and extract to a new, empty directory without overwriting any live database:

```powershell
python -c "from backend.services.offsite_backup import restore_backup_archive; print(restore_backup_archive('fluxline-backup.zip', 'restore-drill'))"
```

The restore helper checks every manifest SHA-256 entry, rejects unsafe archive paths, and runs SQLite `PRAGMA integrity_check`. Inspect `restore-drill/database/fluxline.sqlite3` and `restore-drill/artifacts/`. For an actual recovery, stop the API, preserve the current `/var/data` contents, restore the verified database to `DB_PATH` and artifacts to `BACKUP_DIR`, then restart and verify `/health`, login, organizations, migration history, and backup listings. Keep the original object and current disk snapshot until the recovered service passes validation.

Schedule-page navigation and direct routes are disabled in production until the schedule API, organization isolation, and encrypted credential storage are delivered together. The schedules schema is not part of the initial production feature surface.

## Local Docker development

`docker-compose.yml` uses `ENVIRONMENT=development` by default, permits local signup, and works without S3. Set `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, or an explicit `JWT_SECRET_KEY` in your untracked `.env` when needed. The Docker health check uses `/health`; OAuth secrets are passed at runtime and are not copied into the image.
