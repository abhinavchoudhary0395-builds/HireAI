# HireAI architecture (Phase 1)

## Services
- **client**: React + TypeScript + Vite SPA. Public landing routes are present; authenticated portals are phased in after the API foundation.
- **server**: Express + TypeScript REST API. Owns authentication, authorization, business workflows and PostgreSQL persistence through Prisma.
- **ai-service**: FastAPI microservice for isolated document extraction and ML inference. It must not own user authentication or become the source of truth for recruitment records.
- **postgres**: Relational system of record. Resume binaries belong in private object storage; only storage keys and metadata are persisted.

## Trust boundaries
The browser talks only to the Node API. The Node API authenticates the user, checks role and resource ownership, then calls the private AI service. The AI service receives the minimum required resume/job content and returns structured analysis. All scores are advisory, explainable and versioned; no automated rejection or selection is permitted.

## Data flow
1. Candidate uploads a resume to an authenticated API endpoint.
2. API validates content type, size and ownership, stores the file privately and creates a Resume record.
3. AI service extracts text and structured fields. Candidate reviews extracted fields before profile data is updated.
4. Matching compares job requirements with verified profile/resume evidence and stores score, breakdown, evidence and model version.
5. Recruiter reviews candidates and makes all stage decisions. Status changes create immutable history records and notifications.

## Initial domain model
The Prisma schema defines users and role profiles, companies, jobs and skills, candidate education/experience/projects, resumes and analysis, matches, applications and status history, interviews and feedback, notifications, and audit logs.

## Security decisions
- Password hashes only; never return passwordHash from API responses.
- Access and refresh tokens will use secure HTTP-only cookies with rotation and server-side revocation in Phase 2.
- Enforce role checks and record ownership in service/controller code, not only in React routes.
- Keep resume objects private and serve them through short-lived authorized access.
- Validate uploaded file signatures, size and parsing outcome; extension alone is insufficient.
- AI matching excludes protected characteristics and marks absent resume evidence as unverified, not proof of lack of ability.
