# HireAI — Smart Recruitment & Applicant Tracking System

HireAI is a full-stack recruitment SaaS project designed around secure applicant tracking and explainable, human-reviewed AI assistance.

> **Current state:** Phases 1–5 source implementation is present: authentication, candidate and recruiter portals, private resume handling, AI resume extraction, explainable job matching and recruiter applicant comparison. Local dependency installation, database migration and end-to-end verification are still required.

## Architecture
- `client/` — React, TypeScript, Vite, Tailwind, React Router, TanStack Query, React Hook Form, Zod, Recharts and Lucide.
- `server/` — Express, TypeScript, Prisma and PostgreSQL.
- `ai-service/` — FastAPI service foundation for PDF/DOCX extraction and semantic matching.
- `docs/architecture.md` — service boundaries, data flow and security decisions.

## Prerequisites
- Node.js 20+
- npm 10+
- Docker Desktop (or a local PostgreSQL 16 instance)
- Python 3.11+

## Setup
1. Copy `.env.example` to `.env` and replace both JWT secrets with long random values.
2. Start PostgreSQL: `docker compose up -d postgres`.
3. Install JavaScript dependencies from the repository root: `npm install`.
4. Generate Prisma Client: `npm run db:generate`.
5. Create the initial database migration: `npm run db:migrate`.
6. Start the API in one terminal: `npm run dev:server`.
7. Start the frontend in another terminal: `npm run dev:client`.
8. Start the AI service (optional for Phase 1): `cd ai-service`, create a virtual environment, install `requirements.txt`, then run `uvicorn app.main:app --reload --port 8000`.

Frontend: http://localhost:5173  
Node API health: http://localhost:5000/api/health  
AI service health: http://localhost:8000/health

## Environment variables and external services
Required locally: PostgreSQL connection string and strong JWT secrets. Optional integrations planned for later phases: LLM provider API key (for language-based resume feedback/interview question drafting) and Cloudinary/S3 credentials (private resume object storage). The semantic matching baseline is intended to work without an LLM API key. No credentials are included in this repository.

## Implementation checklist
- [x] Inspect workspace; no pre-existing HireAI repository was present in the working directory.
- [x] Create monorepo and shared environment template.
- [x] Add responsive public landing page and route scaffolding.
- [x] Add Express API foundation, security middleware and health endpoint.
- [x] Add PostgreSQL Docker Compose service.
- [x] Add initial normalized Prisma schema for the core recruitment domain.
- [x] Add FastAPI service foundation and health endpoint.
- [x] Document architecture and setup.
- [ ] Validate schema with Prisma CLI and apply the initial migration (includes RefreshToken).
- [x] Phase 2: candidate/recruiter authentication, refresh-token rotation, RBAC middleware, protected role routes, private admin provisioning command.
- [ ] Phase 2 verification: run auth integration tests against PostgreSQL; dependency installation timed out in this environment.
- [x] Phase 3: candidate portal, private resume storage and application tracking (resume parsing is Phase 5).
- [x] Phase 4: recruiter portal, job management and applicant pipeline.
- [x] Phase 5: PDF/DOCX extraction, structured resume insights, explainable skill/semantic matching, skill gaps, improvement suggestions and recruiter-side applicant comparison.
- [ ] Phase 5 verification: install Python/Node dependencies and run API/database end-to-end checks locally.
- [ ] Phase 6: interviews, notifications and application timeline.
- [ ] Phase 7: administrator portal, moderation and audit workflows.
- [ ] Phase 8: automated tests, accessibility and responsive polish.
- [ ] Phase 9: deployment configuration and production verification.

## Important product constraints
- AI scores are explainable decision-support signals, not hiring decisions.
- Missing resume details are labeled unverified rather than treated as disqualifying.
- Protected characteristics must never be used in candidate scoring.
- Seed/demo content must be clearly labeled and synthetic.
- A feature is not considered complete until its API, UI, authorization and tests work together.

## Phase 2 — Authentication and authorization

The API now supports candidate and recruiter self-registration, login, logout, refresh-token rotation, and an authenticated `/api/auth/me` endpoint. Administrator self-registration is intentionally disabled; provision the first administrator using the private seed command below.

### Authentication setup
1. Copy `.env.example` to `.env` and set `DATABASE_URL`, `JWT_ACCESS_SECRET` (at least 32 characters), and the client origin.
2. For local development use `COOKIE_SECURE=false` and `COOKIE_SAME_SITE=lax`. For a cross-site production frontend/API deployment use HTTPS, `COOKIE_SECURE=true`, and `COOKIE_SAME_SITE=none`.
3. Run `npm install`, `npm run db:generate`, and `npm run db:migrate` to install dependencies, generate Prisma Client and apply the new `RefreshToken` table migration.
4. Start the API and client using `npm run dev:server` and `npm run dev:client`.

### Authentication endpoints
- `POST /api/auth/register` — creates candidate or recruiter accounts. Recruiters must provide a company name. ADMIN is not an allowed public role.
- `POST /api/auth/login` — verifies credentials and issues HTTP-only access and refresh cookies.
- `POST /api/auth/refresh` — rotates the opaque refresh token and issues a new short-lived access token.
- `POST /api/auth/logout` — revokes the current refresh token and clears session cookies.
- `GET /api/auth/me` — returns the authenticated account and profile identity.

Access tokens expire after 15 minutes. Refresh tokens are random opaque values, stored only as SHA-256 hashes, expire after seven days, and are rotated on use. Passwords are hashed with bcrypt (12 rounds). Authentication endpoints have a dedicated rate limit. The API checks account status and role on protected requests; frontend route guards are only a user-experience layer, not the security boundary.

### Provision an administrator (private operation)
Set `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12+ characters), and optionally `ADMIN_NAME` in the server environment, then run `npm run db:seed-admin`. Do not expose these values in frontend environment variables or commit them to source control. The command is an upsert and should only be run by an authorized operator.

### Phase 2 implementation notes
- The registration UI supports Candidate and Recruiter roles; administrator accounts cannot be created from the public form.
- Candidate and recruiter workspaces verify the server-side session and role before rendering.
- Cookies are HTTP-only; JavaScript does not read or store access/refresh tokens.
- Production deployment must use HTTPS and correctly configured CORS origins and cookie settings. If frontend and API are hosted on different sites, `SameSite=None` requires `Secure=true`.
- Run the Prisma migration after installing dependencies. A database connection is required before authentication endpoints can be exercised end-to-end.

## Phase 3 — Candidate portal

Phase 3 adds candidate profile management, private resume uploads, published-job discovery, job applications and application tracking.

### Candidate API
- `GET /api/candidates/me` — read candidate profile and related skills, education, experience, projects and current resumes.
- `PUT /api/candidates/me` — update profile and replace supplied profile collections.
- `GET /api/candidates/dashboard` — database-backed application counts, recent applications and recently published jobs.
- `GET /api/candidates/resume` — list the signed-in candidate's resumes.
- `POST /api/candidates/resume` — upload a PDF or DOCX using multipart field `resume`.
- `GET /api/candidates/resume/:id/download` — download an owned resume (authenticated).
- `GET /api/jobs` — paginated published jobs; supports `search`, `location`, `workplaceType`, `employmentType`, `experience`, `page`, and `limit`.
- `GET /api/jobs/:id` — published job details.
- `POST /api/applications` — apply with `{ "jobId": "...", "resumeId": "..." }` (resumeId optional).
- `GET /api/applications/me` and `GET /api/applications/:id` — candidate-owned application records and status history.
- `PATCH /api/applications/:id/withdraw` — withdraw an eligible application.

### Resume storage
Resume files are stored outside the public web root in `RESUME_STORAGE_DIR` (default `./private-resumes`). The server checks file signatures, accepts PDF/DOCX only, and enforces `MAX_RESUME_SIZE_MB` (default 5). Configure a persistent private volume for deployments; do not serve this directory as static content. For multi-instance production deployments, replace local disk storage with a private S3-compatible bucket or Cloudinary raw/private delivery configuration.

### Phase 3 limitations
- Profile editor currently supports core contact/profile fields and skills. The API supports education, experience and project collections, but dedicated repeatable UI editors are still pending.
- Job discovery includes text/location search and pagination; advanced filters such as salary and experience-level ranges can be expanded.
- Resume parsing, extracted profile review and AI match scores are Phase 5, not included in this phase.
- Job match recommendations are not calculated yet; dashboard recommendations are simply recent published jobs and are labelled accordingly in the interface.

## Phase 4 — Recruiter portal

Phase 4 adds a recruiter-only workspace backed by the authenticated recruiter account and its company/job records. All recruiter endpoints require a valid session and the `RECRUITER` role. Job and application queries are scoped on the server to `recruiterId`; frontend route checks are not used as the security boundary.

### Recruiter API
- `GET /api/recruiter/dashboard` — database-backed opening, application, stage and conversion counts, plus recent applicants and jobs.
- `GET /api/recruiter/company` / `PUT /api/recruiter/company` — read and update the signed-in recruiter's company profile. Verification status remains administrator-controlled.
- `GET /api/recruiter/jobs` — list only jobs created by the signed-in recruiter; optional `status` filter.
- `POST /api/recruiter/jobs` — create a validated draft job with skills, requirements, experience, employment/workplace type, location, salary, openings and deadline.
- `PUT /api/recruiter/jobs/:id` — update an owned draft or published job. Closed and expired jobs are not editable.
- `PATCH /api/recruiter/jobs/:id/status` — publish, close, or return an owned closed job to draft. Expired jobs cannot be reopened.
- `DELETE /api/recruiter/jobs/:id` — delete only an owned draft that has no applications.
- `GET /api/recruiter/applications` — server-side search, status filtering and pagination for applications on the recruiter's jobs.
- `GET /api/recruiter/applications/export` — export the recruiter's applicants to CSV.
- `GET /api/recruiter/applications/:id` — view one application only when its job belongs to the recruiter.
- `GET /api/recruiter/applications/:id/resume` — download the resume attached to an owned application; authorization is checked before file delivery.
- `PATCH /api/recruiter/applications/:id/status` — update an owned application, record status history and an audit event, and notify the candidate.

### Recruiter UI
The `/recruiter` workspace now contains an overview dashboard, job management, applicant review and company profile sections. Recruiters can create/edit jobs, publish and close openings, filter and paginate applicants, open candidate profile details, download an attached resume, update application stages, and export applicant records. New jobs are saved as drafts so the recruiter explicitly chooses when to publish them.

### Application status rules
Recruiters can move non-final applications into `UNDER_REVIEW`, `SHORTLISTED`, `INTERVIEW_SCHEDULED`, `INTERVIEW_COMPLETED`, `SELECTED`, or `REJECTED`. A direct move from `APPLIED` to `SHORTLISTED` is rejected; the application must first be marked `UNDER_REVIEW`. Rejected, selected and withdrawn applications are treated as final in this phase. Every accepted change creates an `ApplicationStatusHistory` row and a candidate notification. The recruiter can record an optional rejection reason.

### Phase 4 notes and limitations
- No Prisma schema change was required, so this phase does not add a database migration. It uses the existing `Company`, `RecruiterProfile`, `Job`, `JobSkill`, `Application`, `ApplicationStatusHistory`, `Notification`, and `AuditLog` models.
- Applicant CSV export currently includes candidate name, email, location, skills, job title, application status and application date. It intentionally does not export resume files or sensitive authentication data.
- The candidate detail drawer shows profile information provided by the candidate. AI matching, candidate comparison, interview scheduling and analytics charts remain later-phase work.
- Resume download requires that the resume file still exists in the configured private storage volume. In production, use persistent private storage and avoid exposing the resume directory as static content.
- Dependency installation timed out in the implementation environment, so a complete TypeScript build, Prisma client validation, database migration and end-to-end tests could not be run here. After restoring dependencies locally, run `npm install`, `npm run db:generate`, `npm run build`, and test the recruiter workflows against a development PostgreSQL database.


## Phase 5 — Resume intelligence and explainable matching

Phase 5 connects the Node API to the private FastAPI AI service. It does not use mock resumes or pretend scores. The service extracts text from actual uploaded PDF/DOCX files, detects a limited catalog of skills and resume sections, and calculates job-related evidence. Scanned/image-only PDFs are not OCR processed and will return a readable extraction error.

### Start the AI service

From the repository root, create a Python environment and install the service requirements:

```powershell
cd ai-service
py -3.11 -m venv .venv
.venv\Scripts\activate
python -m pip install --upgrade pip
pip install -r requirements.txt
$env:AI_SERVICE_API_KEY = 'local-development-key'
uvicorn app.main:app --reload --port 8000
```

Keep this terminal running. The first matching request attempts to load `sentence-transformers/all-MiniLM-L6-v2`; if the model cannot be loaded, the service falls back to TF-IDF text similarity. The first model download can take time. The AI service API key must match `AI_SERVICE_API_KEY` in the Node server environment. The internal AI endpoints should not be exposed publicly.

### Phase 5 candidate features
- Analyse each uploaded resume from the candidate Resume Manager.
- Extract contact details for candidate review, a limited skill catalog, education keywords and section presence. Employment duration is deliberately left unestimated because overlapping role and education dates are difficult to parse reliably.
- Show resume improvement suggestions and skill evidence; the candidate must verify extraction results.
- Calculate a 0–100 resume/job alignment score from required-skill overlap (65%) and semantic/text relevance (35%); if no required skills are configured, text relevance is used.
- Show matched and not-detected required skills and an explanation on the job detail page.
- Persist the analysis in `ResumeAnalysis` and matching evidence in `JobMatch`; expose saved candidate recommendations.
- Let recruiters rank up to 100 applicants for a job they own, using the resume attached to each application.

### Phase 5 API
- `POST /api/ai/resumes/:resumeId/analyze` — candidate-owned resume analysis.
- `GET /api/ai/resumes/:resumeId/analysis` — read saved analysis for an owned resume.
- `POST /api/ai/jobs/:jobId/match` — compare the candidate's current resume with a published job.
- `GET /api/ai/recommendations` — return saved job matches for the signed-in candidate.
- `GET /api/ai/jobs/:jobId/rank-applicants` — recruiter-only ranking for a job owned by the signed-in recruiter.
- AI service internal endpoints: `POST /internal/analyze` and `POST /internal/match`, protected by `X-API-Key`.

### Responsible AI and limitations
- The score is a similarity/alignment signal, not a probability of hiring success, candidate quality, or future performance.
- No automatic shortlisting, rejection or selection occurs. Recruiters must inspect original applications and resumes and make decisions themselves.
- The matching service removes obvious header/contact/demographic lines before similarity scoring and uses job-related skill evidence. This is not a guarantee that every proxy or protected attribute can be detected in arbitrary resume text; human review remains necessary.
- Missing evidence is labelled as “not detected”; it does not prove that a candidate lacks a skill.
- Parsing is heuristic and the skill catalog is deliberately limited. OCR, robust multilingual extraction, deeper work-history parsing, and human-reviewed structured corrections remain future improvements.
- The current semantic model may need to download on first use. If unavailable, TF-IDF fallback is used and recorded as the model version.
- No Prisma schema change was required for Phase 5; existing `ResumeAnalysis` and `JobMatch` models are used.

### Phase 5 verification
The AI service unit tests are in `ai-service/tests/test_resume_ai.py` and can be run with `python -m unittest discover -s tests -v` from `ai-service`. After installing Node dependencies and configuring PostgreSQL, run `npm run db:migrate --workspace server -- --name link_application_resume` (if your local database does not yet have this relation), then `npm run db:generate`, `npm run build`, and exercise the authenticated candidate/recruiter routes with real test accounts and uploaded sample resumes.

## Phase 6 — Interview coordination and notifications

Phase 6 adds recruiter interview scheduling, rescheduling, cancellation and completion, recruiter feedback capture, candidate interview details, and authenticated in-app notifications.

### API
- `GET /api/interviews/me` — candidate's interview schedule.
- `GET /api/interviews` — interviews belonging to the signed-in recruiter's jobs.
- `POST /api/interviews/applications/:applicationId` — schedule an interview and notify the candidate.
- `PATCH /api/interviews/:id` — reschedule, complete, or cancel an interview.
- `PUT /api/interviews/:id/feedback` — save a 1–5 rating, notes and recommendation after completion.
- `GET /api/notifications` — current user's notifications and unread count.
- `PATCH /api/notifications/:id/read` and `PATCH /api/notifications/read-all` — mark notifications read.

Interview and notification tables already existed in the Prisma schema from the earlier foundation, so this phase does not add a schema migration. Run `npm run db:generate` after merging to ensure the local Prisma Client is generated from the schema.

Notifications are in-app only. Email, SMS, calendar invitations, real-time push/WebSocket delivery and automated reminders are not included in this phase.

## Phase 7 — Administrator dashboard and platform governance

Phase 7 adds an administrator-only control center at `/admin`. All `/api/admin` endpoints require a valid active session and the `ADMIN` role; UI route checks are not the security boundary.

### Administrator capabilities
- Overview metrics for users, candidates, recruiters, suspended users, companies, unverified companies, jobs, published jobs, applications and interviews.
- Searchable/paginated user directory with role/status filters. Administrators can activate or suspend candidate and recruiter accounts. An admin cannot suspend their own account or another admin account through this interface.
- Company directory and verification controls. Company verification is administrator-controlled; recruiters cannot change this flag.
- Job moderation with publish/close actions and a required reason. The recruiter who owns the job receives an in-app notification.
- Read-only audit log viewer showing administrative and previously recorded system/recruiter events.
- Administrative actions create `AuditLog` records with actor, entity and before/after context where applicable.

### Phase 7 API
- `GET /api/admin/overview` — platform metrics, recent users and recent audit events.
- `GET /api/admin/users` — searchable, paginated user directory with role/status filters.
- `PATCH /api/admin/users/:id/status` — activate or suspend a non-admin account.
- `GET /api/admin/companies` — company list with search and verification filter.
- `PATCH /api/admin/companies/:id/verification` — verify or remove verification.
- `GET /api/admin/jobs` — job moderation queue with status/search filters.
- `PATCH /api/admin/jobs/:id/moderation` — publish or close a job with a required moderation reason.
- `GET /api/admin/audit-logs` — paginated read-only audit history.

No Prisma schema migration is required for Phase 7; it uses existing `User`, `Company`, `Job`, `Notification`, and `AuditLog` models. To provision the first admin, set `ADMIN_EMAIL`, `ADMIN_PASSWORD` (at least 12 characters), and optionally `ADMIN_NAME` in the server environment, then run `npm run db:seed-admin`. Keep these credentials private and do not expose the seed command or admin credentials in a public deployment.

### Phase 7 verification
After merging the project, run `npm install`, `npm run db:generate`, and `npm run build`. Provision an administrator with the seed command, sign in, and test user suspension/activation, company verification, job moderation, notification delivery to the affected recruiter, and audit log entries against a development database. Full database-backed end-to-end tests still need to be run in the local environment.

## Phase 8 — Quality assurance and UI polish

Phase 8 adds a centralized API error handler (including safe Prisma, malformed JSON and upload errors), a database-aware API readiness endpoint, a client-side rendering error boundary, keyboard focus visibility, reduced-motion support, and a longer API request timeout for resume analysis/matching. It also fixes stale candidate workspace copy and makes the fallback route a genuine not-found page.

### Quality checks

Run from the project root:

```powershell
npm install
npm run build
npm run check:ai
npm run test:ai
```

The AI test suite uses `ai-service/pytest.ini`, so `python -m pytest ai-service/tests -q` also works from the project root.

### Manual regression checklist

- [ ] Register and sign in as a candidate; verify a recruiter/admin cannot enter candidate-only APIs.
- [ ] Upload valid PDF/DOCX, reject unsupported/oversized files, analyse resume and calculate a job match.
- [ ] Apply to a published job; verify duplicate application is rejected and candidate can withdraw an eligible application.
- [ ] Register/sign in as recruiter; create, edit, publish and close an owned job; verify another recruiter cannot modify it.
- [ ] Schedule/reschedule/cancel an interview and verify candidate sees only their own interview and notifications.
- [ ] Sign in as admin; verify user status, company verification, job moderation and audit log workflows.
- [ ] Verify suspended users lose access and cannot refresh an active session.
- [ ] Check mobile widths, keyboard-only navigation, visible focus and reduced-motion settings.
- [ ] Confirm `/api/health` reports database readiness and returns HTTP 503 when the database is unavailable.

Passing automated syntax/unit checks does not replace these end-to-end checks against the configured PostgreSQL database.
