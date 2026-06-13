# Image Processing API

A production-style async image processing system demonstrating the **server-delegates / worker-executes** pattern for CPU-intensive tasks.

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

### How it works

1. **Upload:** `POST /api/upload` accepts an image, creates a job record, enqueues it to BullMQ, and returns `{ job_id, status: "pending" }` immediately
2. **Worker processes:** A separate Node.js process picks up jobs from the queue, runs Sharp to resize/convert the image, and calls back to the API to update job status
3. **Frontend polls:** The browser polls `GET /api/jobs/:id` with exponential backoff (1s → 1.5s → 2.25s → ... max 10s with ±20% jitter)
4. **Download:** When processing completes, the frontend shows a download link pointing to `GET /api/download/:id`

## Quick Start

### With Docker Compose (recommended)

```bash
docker compose up --build
```

This starts three services:
- **Redis** on port 6379
- **API Server** on port 4000
- **Worker** (background processor)

Open http://localhost:4000 in your browser.

### Without Docker

Requires Redis running locally on port 6379.

```bash
npm install
npm run build

# Terminal 1 — API server
npm start

# Terminal 2 — Worker
npm run start:worker
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/upload` | Upload image (multipart form, field: `image`) |
| `GET` | `/api/jobs/:id/status` | Get job status (pending/processing/completed/failed) |
| `GET` | `/api/download/:id` | Download processed image |
| `POST` | `/api/internal/jobs/:id/status` | Internal: worker updates job status |

### Upload Response

```json
{ "job_id": "uuid", "status": "pending" }
```

### Status Response (when completed)

```json
{ "job_id": "uuid", "status": "completed", "download_url": "/api/download/uuid" }
```

## Worker Crash Handling

The system handles worker crashes gracefully through BullMQ's **stalled job detection**:

- The worker must process each job within 60 seconds (lock duration)
- If a worker crashes mid-process, BullMQ detects the stalled job after 30 seconds
- The job is automatically retried (up to 3 attempts with exponential backoff: 2s, 4s, 8s)
- If all retries fail, the job is marked as `failed` and the frontend displays the error

## Frontend Polling Strategy

The frontend uses **exponential backoff with jitter** to avoid overwhelming the API:

- Starts at 1 second
- Increases by 1.5× each poll
- Caps at 10 seconds
- Adds ±20% random jitter to prevent synchronized polling

```javascript
delay = Math.min(delay * 1.5, 10000);
const jitter = delay * 0.2 * (Math.random() * 2 - 1);
setTimeout(check, delay + jitter);
```

## Project Structure

```
src/
├── server.ts                  # API entry point
├── worker.ts                  # Worker entry point
├── app.ts                     # Express app configuration
├── config.ts                  # Shared environment config
├── queue/
│   └── jobQueue.ts           # BullMQ queue setup
├── worker/
│   └── imageProcessor.ts     # BullMQ worker logic
├── controllers/
│   ├── uploadController.ts   # Upload → enqueue
│   ├── jobController.ts      # Job status endpoint
│   ├── downloadController.ts # File download endpoint
│   └── internalController.ts # Worker → API status callback
├── services/
│   ├── imageService.ts       # Sharp image processing
│   └── jobService.ts         # In-memory job store
├── middleware/
│   ├── uploadMiddleware.ts   # Multer file upload
│   └── errorHandler.ts       # Express error handler
└── __tests__/
    ├── api.test.ts           # API endpoint tests
    └── worker.test.ts        # Worker unit tests
```

## Trade-offs

| Decision | Rationale |
|----------|-----------|
| In-memory job store | Simplicity for demo; production would use Redis or a database |
| Worker → API callback | Avoids shared memory; API remains single source of truth |
| BullMQ over raw Redis | Built-in retries, stalled detection, TypeScript support |
| Vanilla HTML frontend | No build step; focused on demonstrating async patterns |
| Exponential backoff with jitter | Prevents thundering herd; jitter prevents synchronized polling |
