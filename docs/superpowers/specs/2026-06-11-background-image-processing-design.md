# Background Image Processing — Design Spec

## Overview

A production-style async image processing system where:
1. A user uploads a large image via a web UI
2. The API server acknowledges immediately with a job ID
3. A separate worker process processes the image in the background
4. The frontend polls for status with exponential backoff
5. When ready, the user can download the processed image

This demonstrates the server-delegates / worker-executes pattern used in production systems for CPU-intensive or time-consuming tasks.

## Architecture

```
┌─────────────┐     HTTP      ┌──────────────┐     BullMQ      ┌──────────────┐
│   Browser    │──────────────▶│  API Server   │──────enqueue───▶│    Worker     │
│  (Frontend)  │◀──────────────│  (Express 5)  │                │  (Node.js)   │
└─────────────┘   polling     └──────────────┘                └──────┬───────┘
         │                         │                                 │
         │                    ┌────┴────┐                     ┌──────┴───────┐
         │                    │  Redis   │◀───────queue───────│  Sharp Image  │
         │                    └─────────┘                     │  Processing  │
         │                                                    └──────────────┘
         └──GET /download/:id──┘                                     │
                                                     processed file written
                                                     to public/uploads/
```

### Flow

1. **Upload:** `POST /api/upload` → API validates file, creates in-memory Job (pending), enqueues to BullMQ, returns `{ job_id, status: "pending" }` immediately
2. **Worker picks up:** BullMQ delivers job to worker → Sharp processes image → writes to `public/uploads/` → calls API to update job status (completed/failed)
3. **Polling:** Frontend calls `GET /api/jobs/:id` with exponential backoff → gets status + download URL when complete
4. **Download:** `GET /api/download/:id` → serves processed file from `public/uploads/`

## Tech Stack

- **API Server:** Express 5, TypeScript 6, Node.js 20
- **Queue:** BullMQ (Redis-backed)
- **Image Processing:** Sharp (existing)
- **Frontend:** Vanilla HTML + Fetch API (served from Express `public/`)
- **Containerization:** Docker Compose (Redis + API + Worker)
- **Testing:** Vitest + Supertest

## Components

### 1. API Server (`src/server.ts`)

Replaces existing `index.ts`. Same Express app, same routes, but `uploadController` now enqueues jobs via BullMQ instead of using `setTimeout`.

**Endpoints:**
- `GET /api/health` — health check
- `POST /api/upload` — accepts image, enqueues job, returns job ID
- `GET /api/jobs/:id` — returns job status and download URL (when complete)
- `GET /api/download/:id` — serves processed image file
- `POST /api/internal/jobs/:id/status` — internal endpoint for worker to update job status

### 2. Worker (`src/worker.ts`)

Separate Node.js process that connects to Redis and listens for BullMQ jobs.

- Processes one job at a time (configurable concurrency)
- Calls Sharp to resize/convert image (existing `ImageService`)
- On success: calls API's internal endpoint to mark job completed
- On failure: calls API's internal endpoint to mark job failed; BullMQ handles retries

### 3. BullMQ Queue (`src/queue/jobQueue.ts`)

- Queue name: `image-processing`
- Job payload: `{ jobId: string, filePath: string, originalName: string }`
- Default job options: `{ attempts: 3, backoff: { type: 'exponential', delay: 2000 } }`
- Stalled interval: 30000ms (detects crashed workers)
- Max stalled count: 2 (retry twice before marking failed)

### 4. Frontend (`public/index.html`)

Single HTML file with embedded CSS/JS:
- Drag-and-drop or file input for image upload
- Shows job ID and status after upload
- Polls `GET /api/jobs/:id` with exponential backoff:
  - Start: 1 second
  - Max: 10 seconds
  - Jitter: ±20%
  - Stops on `completed` or `failed` status
- Shows download button when complete
- Shows error message on failure

### 5. Crash Handling

BullMQ's stalled job detection:
- Worker must call `job.updateProgress()` or complete within `stalledInterval`
- If worker crashes, BullMQ detects the stalled job and re-queues it
- After `maxStalledCount` failures, job is moved to failed state
- API exposes failed status to frontend so user sees the error

## File Structure

```
src/
├── server.ts                    # NEW — API entry point
├── worker.ts                    # NEW — Worker entry point
├── config.ts                    # NEW — shared Redis/env config
├── queue/
│   └── jobQueue.ts             # NEW — BullMQ queue setup
├── worker/
│   └── imageProcessor.ts       # NEW — BullMQ worker logic
├── controllers/
│   ├── uploadController.ts     # MODIFIED — enqueue via BullMQ
│   └── downloadController.ts   # KEEP — unchanged
├── services/
│   ├── imageService.ts         # KEEP — Sharp processing (used by worker)
│   └── jobService.ts           # KEEP — in-memory job store
├── routes/
│   └── uploadRoutes.ts         # KEEP — unchanged
├── __tests__/
│   ├── api.test.ts             # MODIFIED — update for queue integration
│   ├── worker.test.ts          # NEW — unit tests for processor
│   └── integration.test.ts     # NEW — full upload→process→download flow
public/
├── index.html                  # NEW — upload/poll/download UI
└── uploads/                    # KEEP — processed images stored here
docker-compose.yml              # NEW
Dockerfile                      # MODIFIED — support both server and worker commands
.env                            # MODIFIED — add REDIS_URL
README.md                       # NEW — architecture explanation
```

## Docker Compose

```yaml
services:
  redis:
    image: redis:alpine
    ports:
      - "6379:6379"
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      retries: 3

  server:
    build: .
    command: ["node", "dist/server.js"]
    ports:
      - "4000:4000"
    depends_on:
      redis:
        condition: service_healthy
    environment:
      - PORT=4000
      - REDIS_URL=redis://redis:6379

  worker:
    build: .
    command: ["node", "dist/worker.js"]
    depends_on:
      redis:
        condition: service_healthy
    environment:
      - REDIS_URL=redis://redis:6379
      - API_URL=http://server:4000
```

Single Dockerfile, two entry points via different `command` values.

## Testing Strategy

### Unit Tests
- **`worker.test.ts`**: Test image processor logic in isolation. Mock BullMQ job object, verify Sharp calls, verify API callback on success/failure.
- **`imageService.test.ts`**: Existing Sharp logic tests (already works).

### Integration Tests
- **`api.test.ts`** (modified): Update existing tests to account for BullMQ. For integration tests, use a test Redis instance (or mock BullMQ at the queue level).
- **`integration.test.ts`**: Full flow — upload file → poll status → download processed file. Verifies the complete async pipeline.

### Frontend
- Manual verification (vanilla HTML/JS, no test framework needed).

## README Sections

1. **Architecture diagram + explanation** — why async processing, when to use this pattern
2. **Quick start** — `docker compose up --build`
3. **API documentation** — all endpoints, request/response formats
4. **Worker crash handling** — stalled job detection explanation
5. **Frontend polling strategy** — exponential backoff with jitter
6. **Trade-offs** — in-memory job store, single worker concurrency, etc.

## Decisions & Trade-offs

| Decision | Rationale |
|----------|-----------|
| In-memory job store | Keeps existing pattern; acceptable for demo/portfolio. Production would use Redis or DB. |
| Worker → API callback for status | Avoids shared memory across processes; API remains single source of truth. |
| BullMQ over raw Redis streams | Battle-tested retries, stalled detection, TypeScript support. Minimal overhead. |
| Vanilla HTML frontend | No build step, focused on demonstrating the async pattern, not frontend complexity. |
| Single Dockerfile | Simpler than multi-image builds; different commands via docker-compose. |
| Exponential backoff with jitter | Prevents thundering herd on API; jitter prevents synchronized polling from multiple clients. |
