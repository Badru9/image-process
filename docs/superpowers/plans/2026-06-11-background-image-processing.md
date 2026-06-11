# Background Image Processing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform the in-process `setTimeout` image processing into a production-style async system with a separate worker process, BullMQ queue, Docker Compose orchestration, and a polling frontend.

**Architecture:** Two entry points (`server.ts` for API, `worker.ts` for background processing) sharing the same `src/` tree. BullMQ over Redis bridges them. The worker calls back to the API via HTTP to update job status. Frontend in `public/index.html` polls with exponential backoff.

**Tech Stack:** Express 5, TypeScript 6, BullMQ, Redis, Sharp, Vitest, Docker Compose

---

### Task 1: Install dependencies and create shared config

**Files:**
- Create: `src/config.ts`
- Modify: `package.json`
- Modify: `.env`

- [ ] **Step 1: Install BullMQ and ioredis**

Run: `npm install bullmq ioredis`
Expected: packages added to dependencies in package.json

- [ ] **Step 2: Install dev types for ioredis**

Run: `npm install -D @types/ioredis`
Expected: if available; BullMQ bundles its own types, ioredis types are optional

- [ ] **Step 3: Update .env with Redis and API URLs**

Write to `.env`:
```
PORT=4000
REDIS_URL=redis://localhost:6379
API_URL=http://localhost:4000
```

- [ ] **Step 4: Create shared config module**

Write to `src/config.ts`:
```typescript
export const config = {
  port: parseInt(process.env.PORT || "4000", 10),
  redisUrl: process.env.REDIS_URL || "redis://localhost:6379",
  apiUrl: process.env.API_URL || "http://localhost:4000",
  uploadsDir: "./public/uploads",
} as const;
```

- [ ] **Step 5: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json .env src/config.ts
git commit -m "feat: add bullmq, ioredis, and shared config"
```

---

### Task 2: Create BullMQ queue setup

**Files:**
- Create: `src/queue/jobQueue.ts`

- [ ] **Step 1: Write the queue module**

Write to `src/queue/jobQueue.ts`:
```typescript
import { Queue } from "bullmq";
import { config } from "../config.js";

export interface ImageJobData {
  jobId: string;
  filePath: string;
  originalName: string;
}

const connection = { url: config.redisUrl };

const imageQueue = new Queue<ImageJobData>("image-processing", {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 2000,
    },
    removeOnComplete: { age: 3600, count: 100 },
    removeOnFail: { age: 86400, count: 200 },
  },
});

export { imageQueue };
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors (queue is importable but not used yet)

- [ ] **Step 3: Commit**

```bash
git add src/queue/jobQueue.ts
git commit -m "feat: add BullMQ image-processing queue"
```

---

### Task 3: Create worker entry point and image processor

**Files:**
- Create: `src/worker.ts`
- Create: `src/worker/imageProcessor.ts`

- [ ] **Step 1: Write the image processor worker logic**

Write to `src/worker/imageProcessor.ts`:
```typescript
import { Worker, Job } from "bullmq";
import { config } from "../config.js";
import { ImageService } from "../services/imageService.js";
import type { ImageJobData } from "../queue/jobQueue.js";

const connection = { url: config.redisUrl };

async function updateJobStatus(
  jobId: string,
  status: string,
  data?: Record<string, unknown>,
): Promise<void> {
  const url = `${config.apiUrl}/api/internal/jobs/${jobId}/status`;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, ...data }),
    });
  } catch (err) {
    console.error(`Failed to update job ${jobId} status:`, err);
  }
}

function createImageWorker(): Worker<ImageJobData> {
  const imageService = new ImageService();

  const worker = new Worker<ImageJobData>(
    "image-processing",
    async (job: Job<ImageJobData>) => {
      const { jobId, filePath } = job.data;
      console.log(`Worker processing job ${jobId}`);

      try {
        await updateJobStatus(jobId, "processing");

        const { readFile } = await import("fs/promises");
        const fileBuffer = await readFile(filePath);

        await imageService.processImage(jobId, fileBuffer);

        const downloadUrl = `/uploads/${jobId}.webp`;
        const processedFilePath = `./public/uploads/${jobId}.webp`;
        await updateJobStatus(jobId, "completed", {
          downloadUrl,
          processedFilePath,
        });

        console.log(`Job ${jobId} completed successfully`);
        return { success: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await updateJobStatus(jobId, "failed", { error: message });
        console.error(`Job ${jobId} failed:`, message);
        throw err; // re-throw so BullMQ marks as failed
      }
    },
    {
      connection,
      concurrency: 1,
      stalledInterval: 30000,
      lockDuration: 60000,
    },
  );

  worker.on("failed", (job, err) => {
    console.error(`Job ${job?.id} failed after all attempts:`, err.message);
  });

  worker.on("error", (err) => {
    console.error("Worker error:", err);
  });

  return worker;
}

export { createImageWorker };
```

- [ ] **Step 2: Write the worker entry point**

Write to `src/worker.ts`:
```typescript
import dotenv from "dotenv";
dotenv.config();

import { createImageWorker } from "./worker/imageProcessor.js";

const worker = createImageWorker();

function shutdown(signal: string): void {
  console.log(`\n${signal} received — shutting down worker gracefully`);
  worker.close().then(() => {
    console.log("Worker closed.");
    process.exit(0);
  });
  setTimeout(() => {
    console.error("Shutdown timed out — forcing exit");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("unhandledRejection", (reason: unknown) => {
  console.error("Unhandled rejection:", reason);
});

process.on("uncaughtException", (error: Error) => {
  console.error("Uncaught exception:", error);
  process.exit(1);
});

console.log("Worker started — listening for image-processing jobs");
```

- [ ] **Step 3: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 4: Commit**

```bash
git add src/worker.ts src/worker/imageProcessor.ts
git commit -m "feat: add worker entry point and image processor"
```

---

### Task 4: Add internal status update endpoint to API

**Files:**
- Modify: `src/app.ts`
- Create: `src/controllers/internalController.ts`

- [ ] **Step 1: Write the internal status controller**

Write to `src/controllers/internalController.ts`:
```typescript
import { Request, Response } from "express";
import { jobService } from "../services/jobService.js";

const internalStatusHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { jobId } = req.params;
    const { status, downloadUrl, processedFilePath, error } = req.body;

    if (!jobId || typeof jobId !== "string") {
      res.status(400).json({ error: "Job ID is required" });
      return;
    }

    const job = jobService.getJob(jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    switch (status) {
      case "processing":
        jobService.updateJobStatus(jobId, { status: "processing" });
        break;
      case "completed":
        jobService.completeJob(
          jobId,
          downloadUrl || `/api/download/${jobId}`,
          processedFilePath || `./public/uploads/${jobId}.webp`,
        );
        break;
      case "failed":
        jobService.failJob(jobId, error || "Unknown error");
        break;
      default:
        res.status(400).json({ error: `Invalid status: ${status}` });
        return;
    }

    res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Internal status update error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
};

export { internalStatusHandler };
```

- [ ] **Step 2: Register the internal route in app.ts**

In `src/app.ts`, add import and route. The file currently imports `uploadHandler`, `jobHandler`, `downloadHandler`. Add:

After the existing imports (line 6), add:
```typescript
import { internalStatusHandler } from "./controllers/internalController.js";
```

After the existing routes (after line 27), add:
```typescript
app.post("/api/internal/jobs/:jobId/status", internalStatusHandler);
```

- [ ] **Step 3: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 4: Commit**

```bash
git add src/app.ts src/controllers/internalController.ts
git commit -m "feat: add internal status update endpoint for worker callbacks"
```

---

### Task 5: Modify upload controller to enqueue via BullMQ

**Files:**
- Modify: `src/controllers/uploadController.ts`

- [ ] **Step 1: Rewrite upload controller to use BullMQ**

Replace the entire content of `src/controllers/uploadController.ts` with:
```typescript
import { Request, Response } from "express";
import { jobService } from "../services/jobService.js";
import { imageQueue } from "../queue/jobQueue.js";
import { uploadSingle } from "../middleware/uploadMiddleware.js";

const uploadHandler = [
  uploadSingle,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const file = req.file;

      if (!file) {
        res.status(400).json({ error: "No image file provided" });
        return;
      }

      const validTypes = ["image/jpeg", "image/png", "image/webp"];
      if (!validTypes.includes(file.mimetype)) {
        res.status(400).json({
          error: "Invalid file type. Only JPG, PNG, and WebP are allowed.",
        });
        return;
      }

      const maxSize = 20 * 1024 * 1024;
      if (file.size > maxSize) {
        res.status(400).json({
          error: "File too large. Maximum size is 20MB.",
        });
        return;
      }

      // Save uploaded file to disk so the worker can read it
      const { writeFile, mkdir } = await import("fs/promises");
      const { resolve } = await import("path");
      const uploadsDir = resolve("./public/uploads");
      await mkdir(uploadsDir, { recursive: true });
      const tempPath = resolve(uploadsDir, `temp-${Date.now()}-${file.originalname}`);
      await writeFile(tempPath, file.buffer);

      // Create job in-memory store
      const job = jobService.createJob({
        fileName: file.originalname,
        fileType: file.mimetype,
        fileSize: file.size,
      });

      // Enqueue to BullMQ for worker processing
      await imageQueue.add("process-image", {
        jobId: job.id,
        filePath: tempPath,
        originalName: file.originalname,
      });

      res.status(200).json({ job_id: job.id, status: "pending" });
    } catch (error) {
      console.error("Upload error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  },
];

export { uploadHandler };
```

Key changes:
- Removed `ImageService` import (worker handles processing now)
- Saves uploaded file to disk so worker can read it
- Enqueues job via `imageQueue.add()` instead of `setTimeout`
- Returns immediately with job ID

- [ ] **Step 2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 3: Commit**

```bash
git add src/controllers/uploadController.ts
git commit -m "feat: upload controller enqueues jobs via BullMQ"
```

---

### Task 6: Create API entry point (server.ts)

**Files:**
- Create: `src/server.ts`

- [ ] **Step 1: Write server.ts**

Write to `src/server.ts`:
```typescript
import dotenv from "dotenv";
dotenv.config();

import app from "./app.js";
import { config } from "./config.js";

const server = app.listen(config.port, () => {
  console.log(`API server is running on port ${config.port}`);
});

function shutdown(signal: string): void {
  console.log(`\n${signal} received — shutting down gracefully`);
  server.close(() => {
    console.log("All connections closed.");
    process.exit(0);
  });
  setTimeout(() => {
    console.error("Shutdown timed out — forcing exit");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("unhandledRejection", (reason: unknown) => {
  console.error("Unhandled rejection:", reason);
});

process.on("uncaughtException", (error: Error) => {
  console.error("Uncaught exception:", error);
  process.exit(1);
});
```

Note: This is nearly identical to the existing `src/index.ts`, but adds `dotenv.config()` at the top and uses `config.port`.

- [ ] **Step 2: Update package.json scripts**

In `package.json`, update the `start` script and add a worker script:
```json
"start": "node dist/server.js",
"start:worker": "node dist/worker.js",
```

The `dev` script can stay pointing to `index.ts` for backward compatibility, or update to `server.ts`.

- [ ] **Step 3: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 4: Commit**

```bash
git add src/server.ts package.json
git commit -m "feat: add server.ts entry point with dotenv config"
```

---

### Task 7: Write worker unit tests

**Files:**
- Create: `src/__tests__/worker.test.ts`

- [ ] **Step 1: Write worker unit tests**

Write to `src/__tests__/worker.test.ts`:
```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Job } from "bullmq";
import type { ImageJobData } from "../queue/jobQueue.js";

// Mock fetch globally for status update calls
const mockFetch = vi.fn().mockResolvedValue({ ok: true });
vi.stubGlobal("fetch", mockFetch);

// Mock fs/promises
const mockReadFile = vi.fn().mockResolvedValue(Buffer.from("fake-image-data"));
vi.mock("fs/promises", () => ({
  readFile: (...args: unknown[]) => mockReadFile(...args),
}));

// Mock ImageService
const mockProcessImage = vi.fn().mockResolvedValue(undefined);
vi.mock("../services/imageService.js", () => ({
  ImageService: vi.fn().mockImplementation(() => ({
    processImage: mockProcessImage,
  })),
}));

// Mock BullMQ Worker
let capturedProcessor: ((job: Job<ImageJobData>) => Promise<unknown>) | null = null;
vi.mock("bullmq", () => ({
  Worker: vi.fn().mockImplementation((_name: string, processor: (job: Job<ImageJobData>) => Promise<unknown>) => {
    capturedProcessor = processor;
    return {
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };
  }),
}));

describe("Image Processor Worker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedProcessor = null;
  });

  it("processes a job and calls API to update status to completed", async () => {
    // Import after mocks are set up — this triggers Worker construction
    const { createImageWorker } = await import("../worker/imageProcessor.js");
    createImageWorker();

    expect(capturedProcessor).not.toBeNull();

    const mockJob = {
      data: {
        jobId: "test-job-123",
        filePath: "/tmp/test-image.jpg",
        originalName: "test.jpg",
      },
    } as unknown as Job<ImageJobData>;

    const result = await capturedProcessor!(mockJob);

    // Verify file was read
    expect(mockReadFile).toHaveBeenCalledWith("/tmp/test-image.jpg");

    // Verify image was processed
    expect(mockProcessImage).toHaveBeenCalledWith("test-job-123", expect.any(Buffer));

    // Verify status update calls
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/internal/jobs/test-job-123/status"),
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"processing"'),
      }),
    );

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/internal/jobs/test-job-123/status"),
      expect.objectContaining({
        body: expect.stringContaining('"completed"'),
      }),
    );

    expect(result).toEqual({ success: true });
  });

  it("calls API to update status to failed on error", async () => {
    mockProcessImage.mockRejectedValueOnce(new Error("Sharp failed"));

    const { createImageWorker } = await import("../worker/imageProcessor.js");
    createImageWorker();

    const mockJob = {
      data: {
        jobId: "test-job-456",
        filePath: "/tmp/bad-image.jpg",
        originalName: "bad.jpg",
      },
    } as unknown as Job<ImageJobData>;

    await expect(capturedProcessor!(mockJob)).rejects.toThrow("Sharp failed");

    // Verify failed status was sent
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/internal/jobs/test-job-456/status"),
      expect.objectContaining({
        body: expect.stringContaining('"failed"'),
      }),
    );
  });
});
```

- [ ] **Step 2: Run the worker tests**

Run: `npx vitest run src/__tests__/worker.test.ts`
Expected: both tests pass

- [ ] **Step 3: Commit**

```bash
git add src/__tests__/worker.test.ts
git commit -m "test: add worker unit tests with mocked BullMQ"
```

---

### Task 8: Create frontend HTML/CSS/JS

**Files:**
- Create: `src/public/index.html`

- [ ] **Step 1: Write the frontend**

Write to `src/public/index.html`:
```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Image Processing</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; color: #333; display: flex; justify-content: center; padding: 2rem; }
    .container { max-width: 600px; width: 100%; }
    h1 { margin-bottom: 1.5rem; font-size: 1.5rem; }
    .upload-zone { border: 2px dashed #ccc; border-radius: 8px; padding: 2rem; text-align: center; cursor: pointer; transition: border-color 0.2s; }
    .upload-zone.dragover { border-color: #4a90d9; background: #f0f7ff; }
    .upload-zone p { margin-bottom: 0.5rem; }
    .upload-zone small { color: #888; }
    input[type="file"] { display: none; }
    .status { margin-top: 1.5rem; padding: 1rem; border-radius: 8px; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    .status h2 { font-size: 1rem; margin-bottom: 0.5rem; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 0.8rem; font-weight: 600; }
    .badge.pending { background: #fff3cd; color: #856404; }
    .badge.processing { background: #cce5ff; color: #004085; }
    .badge.completed { background: #d4edda; color: #155724; }
    .badge.failed { background: #f8d7da; color: #721c24; }
    .download-btn { display: inline-block; margin-top: 0.75rem; padding: 0.5rem 1rem; background: #4a90d9; color: #fff; border: none; border-radius: 4px; cursor: pointer; text-decoration: none; font-size: 0.9rem; }
    .download-btn:hover { background: #357abd; }
    .error-msg { color: #721c24; margin-top: 0.5rem; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <div class="container">
    <h1>📷 Image Processor</h1>

    <div class="upload-zone" id="dropZone">
      <p>Drag &amp; drop an image here, or click to select</p>
      <small>JPG, PNG, WebP — max 20 MB</small>
      <input type="file" id="fileInput" accept="image/jpeg,image/png,image/webp" />
    </div>

    <div class="status hidden" id="statusPanel">
      <h2>Job Status</h2>
      <p>Job ID: <code id="jobId"></code></p>
      <p>Status: <span class="badge" id="statusBadge"></span></p>
      <div id="errorSection" class="hidden">
        <p class="error-msg" id="errorMsg"></p>
      </div>
      <div id="downloadSection" class="hidden">
        <a class="download-btn" id="downloadBtn" href="#" download>Download Processed Image</a>
      </div>
    </div>
  </div>

  <script>
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileInput');
    const statusPanel = document.getElementById('statusPanel');
    const jobIdEl = document.getElementById('jobId');
    const statusBadge = document.getElementById('statusBadge');
    const errorSection = document.getElementById('errorSection');
    const errorMsg = document.getElementById('errorMsg');
    const downloadSection = document.getElementById('downloadSection');
    const downloadBtn = document.getElementById('downloadBtn');

    // Click to select file
    dropZone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      if (e.target.files.length > 0) uploadFile(e.target.files[0]);
    });

    // Drag and drop
    dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      if (e.dataTransfer.files.length > 0) uploadFile(e.dataTransfer.files[0]);
    });

    async function uploadFile(file) {
      const formData = new FormData();
      formData.append('image', file);

      try {
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await res.json();

        if (!res.ok) {
          alert(data.error || 'Upload failed');
          return;
        }

        showStatus(data.job_id, 'pending');
        pollStatus(data.job_id);
      } catch (err) {
        alert('Upload failed: ' + err.message);
      }
    }

    function showStatus(jobId, status, error) {
      statusPanel.classList.remove('hidden');
      jobIdEl.textContent = jobId;
      statusBadge.textContent = status;
      statusBadge.className = 'badge ' + status;
      errorSection.classList.add('hidden');
      downloadSection.classList.add('hidden');

      if (status === 'failed' && error) {
        errorSection.classList.remove('hidden');
        errorMsg.textContent = error;
      }
    }

    function pollStatus(jobId) {
      let delay = 1000;       // Start at 1 second
      const maxDelay = 10000;  // Cap at 10 seconds
      let attempts = 0;

      async function check() {
        attempts++;
        try {
          const res = await fetch('/api/jobs/' + jobId + '/status');
          const data = await res.json();

          showStatus(jobId, data.status, data.error);

          if (data.status === 'completed') {
            downloadSection.classList.remove('hidden');
            downloadBtn.href = data.download_url;
            return; // Stop polling
          }

          if (data.status === 'failed') {
            return; // Stop polling
          }

          // Exponential backoff with jitter
          delay = Math.min(delay * 1.5, maxDelay);
          const jitter = delay * 0.2 * (Math.random() * 2 - 1); // ±20%
          setTimeout(check, delay + jitter);
        } catch (err) {
          // Network error — retry with same delay
          setTimeout(check, delay);
        }
      }

      check();
    }
  </script>
</body>
</html>
```

- [ ] **Step 2: Verify the file exists**

Run: `ls src/public/index.html` (or verify in file explorer)
Expected: file exists

- [ ] **Step 3: Commit**

```bash
git add src/public/index.html
git commit -m "feat: add frontend with drag-drop upload and exponential backoff polling"
```

---

### Task 9: Serve the frontend from Express

**Files:**
- Modify: `src/app.ts`

- [ ] **Step 1: Add static file serving to app.ts**

In `src/app.ts`, add static middleware after the existing middleware setup (after line 13 `app.use(express.urlencoded({ extended: true }))`), before the routes:

```typescript
import { resolve } from "path";

// ... existing middleware ...

app.use(express.static(resolve("src/public")));
```

Also update the root route to redirect to the frontend:
```typescript
app.get("/", (_req: Request, res: Response) => {
  res.redirect("/");
});
```

Actually, the root `/` route currently returns JSON. Replace it with a redirect to the frontend:

Replace the existing root route (lines 14-18):
```typescript
app.get("/", (_req: Request, _res: Response) => {
  _res.redirect("/index.html");
});
```

Full updated `src/app.ts`:
```typescript
import express, { Request, Response } from "express";
import cors from "cors";
import { resolve } from "path";
import { errorHandler } from "./middleware/errorHandler.js";
import { uploadHandler } from "./controllers/uploadController.js";
import { jobHandler } from "./controllers/jobController.js";
import { downloadHandler } from "./controllers/downloadController.js";
import { internalStatusHandler } from "./controllers/internalController.js";

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(resolve("src/public")));

app.get("/", (_req: Request, res: Response) => {
  res.redirect("/index.html");
});

app.get("/api/health", (_req: Request, res: Response) => {
  res.status(200).json({ status: "ok", uptime: process.uptime() });
});

app.post("/api/upload", uploadHandler);
app.get("/api/jobs/:jobId/status", jobHandler);
app.get("/api/download/:jobId", downloadHandler);
app.post("/api/internal/jobs/:jobId/status", internalStatusHandler);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "Route not found" });
});

app.use(errorHandler);

export default app;
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 3: Commit**

```bash
git add src/app.ts
git commit -m "feat: serve frontend from Express static middleware"
```

---

### Task 10: Create Docker Compose setup

**Files:**
- Modify: `Dockerfile`
- Create: `docker-compose.yml`

- [ ] **Step 1: Update the Dockerfile**

Replace `Dockerfile` with:
```dockerfile
FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Ensure uploads directory exists
RUN mkdir -p public/uploads

USER node

EXPOSE 4000
```

Note: Removed the CMD line — docker-compose specifies the command per service.

- [ ] **Step 2: Create docker-compose.yml**

Write to `docker-compose.yml`:
```yaml
services:
  redis:
    image: redis:alpine
    ports:
      - "6379:6379"
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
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
      - API_URL=http://localhost:4000
    volumes:
      - uploads:/app/public/uploads

  worker:
    build: .
    command: ["node", "dist/worker.js"]
    depends_on:
      redis:
        condition: service_healthy
    environment:
      - REDIS_URL=redis://redis:6379
      - API_URL=http://server:4000
    volumes:
      - uploads:/app/public/uploads

volumes:
  uploads:
```

Key detail: Both `server` and `worker` share the `uploads` volume so the worker can write processed images that the server can serve.

- [ ] **Step 3: Update .dockerignore if it exists, or create one**

Write to `.dockerignore`:
```
node_modules
dist
.env
.git
*.md
```

- [ ] **Step 4: Commit**

```bash
git add Dockerfile docker-compose.yml .dockerignore
git commit -m "feat: add Docker Compose with Redis, server, and worker services"
```

---

### Task 11: Write integration tests

**Files:**
- Modify: `src/__tests__/api.test.ts`

- [ ] **Step 1: Update existing API tests**

The existing tests use the `setTimeout` approach which still works for the API layer (the upload creates a job and returns pending). However, the "eventually reaches completed" test will now require the worker to process — which needs Redis. Update the tests to work both with and without Redis.

Replace `src/__tests__/api.test.ts` with:
```typescript
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import request from "supertest";
import app from "../app.js";
import { jobService } from "../services/jobService.js";

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Minimal valid 1×1 JPEG */
function makeMinimalJpeg(): Buffer {
  return Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsL" +
      "DBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/" +
      "2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy" +
      "MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QA" +
      "HwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUF" +
      "BAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkK" +
      "FhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1" +
      "dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXG" +
      "x8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEB" +
      "AQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAEC" +
      "AxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYI4Q/" +
      "E0kqwVJjTTO08SUGFRtQMigTL/xAAbEQEBAAIDAQAAAAAAAAAAAAABAAIREiEx" +
      "Qf/aAAwDAQACEQMRAD8ApsD/2Q==",
    "base64",
  );
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe("Image Processing API", () => {
  afterEach(() => {
    jobService.jobs.clear();
  });

  // ── Health ──────────────────────────────────────────────────────────────

  describe("GET /api/health", () => {
    it("returns 200 with status ok", async () => {
      const res = await request(app).get("/api/health");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("ok");
      expect(typeof res.body.uptime).toBe("number");
    });
  });

  // ── Upload ──────────────────────────────────────────────────────────────

  describe("POST /api/upload", () => {
    it("rejects request with no file", async () => {
      const res = await request(app).post("/api/upload");
      expect(res.status).toBe(400);
      expect(res.body.error).toBeDefined();
    });

    it("accepts a valid JPEG and returns job_id + status pending", async () => {
      const jpeg = makeMinimalJpeg();
      const res = await request(app)
        .post("/api/upload")
        .attach("image", jpeg, {
          filename: "test.jpg",
          contentType: "image/jpeg",
        });

      expect(res.status).toBe(200);
      expect(res.body.job_id).toBeDefined();
      expect(typeof res.body.job_id).toBe("string");
      expect(res.body.status).toBe("pending");
    });
  });

  // ── Status ──────────────────────────────────────────────────────────────

  describe("GET /api/jobs/:jobId/status", () => {
    it("returns 404 for a non-existent job", async () => {
      const res = await request(app).get(
        "/api/jobs/00000000-0000-0000-0000-000000000000/status",
      );
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Job not found");
    });

    it("returns job status for a valid job", async () => {
      const jpeg = makeMinimalJpeg();
      const uploadRes = await request(app)
        .post("/api/upload")
        .attach("image", jpeg, {
          filename: "test.jpg",
          contentType: "image/jpeg",
        });
      const jobId = uploadRes.body.job_id;

      const res = await request(app).get(`/api/jobs/${jobId}/status`);
      expect(res.status).toBe(200);
      expect(res.body.job_id).toBe(jobId);
      expect(["pending", "processing", "completed", "failed"]).toContain(
        res.body.status,
      );
    });

    it("returns correct structure for completed job (via internal endpoint)", async () => {
      const jpeg = makeMinimalJpeg();
      const uploadRes = await request(app)
        .post("/api/upload")
        .attach("image", jpeg, {
          filename: "test.jpg",
          contentType: "image/jpeg",
        });
      const jobId = uploadRes.body.job_id;

      // Simulate worker completing the job via internal endpoint
      await request(app)
        .post(`/api/internal/jobs/${jobId}/status`)
        .send({ status: "completed", downloadUrl: `/api/download/${jobId}` });

      const res = await request(app).get(`/api/jobs/${jobId}/status`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("completed");
      expect(res.body.download_url).toBe(`/api/download/${jobId}`);
    });

    it("returns correct structure for failed job (via internal endpoint)", async () => {
      const jpeg = makeMinimalJpeg();
      const uploadRes = await request(app)
        .post("/api/upload")
        .attach("image", jpeg, {
          filename: "test.jpg",
          contentType: "image/jpeg",
        });
      const jobId = uploadRes.body.job_id;

      // Simulate worker failing the job
      await request(app)
        .post(`/api/internal/jobs/${jobId}/status`)
        .send({ status: "failed", error: "Sharp processing error" });

      const res = await request(app).get(`/api/jobs/${jobId}/status`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("failed");
      expect(res.body.error).toBe("Sharp processing error");
    });
  });

  // ── Internal Status Endpoint ──────────────────────────────────────────

  describe("POST /api/internal/jobs/:jobId/status", () => {
    it("returns 404 for non-existent job", async () => {
      const res = await request(app)
        .post("/api/internal/jobs/00000000-0000-0000-0000-000000000000/status")
        .send({ status: "completed" });
      expect(res.status).toBe(404);
    });

    it("returns 400 for invalid status", async () => {
      const jpeg = makeMinimalJpeg();
      const uploadRes = await request(app)
        .post("/api/upload")
        .attach("image", jpeg, {
          filename: "test.jpg",
          contentType: "image/jpeg",
        });
      const jobId = uploadRes.body.job_id;

      const res = await request(app)
        .post(`/api/internal/jobs/${jobId}/status`)
        .send({ status: "invalid" });
      expect(res.status).toBe(400);
    });
  });

  // ── Download ────────────────────────────────────────────────────────────

  describe("GET /api/download/:jobId", () => {
    it("returns 404 for non-existent job", async () => {
      const res = await request(app).get(
        "/api/download/00000000-0000-0000-0000-000000000000",
      );
      expect(res.status).toBe(404);
    });

    it("returns 400 if job is not yet completed", async () => {
      const jpeg = makeMinimalJpeg();
      const uploadRes = await request(app)
        .post("/api/upload")
        .attach("image", jpeg, {
          filename: "test.jpg",
          contentType: "image/jpeg",
        });
      const jobId = uploadRes.body.job_id;

      const res = await request(app).get(`/api/download/${jobId}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("not completed");
    });
  });

  // ── 404 catch-all ───────────────────────────────────────────────────────

  describe("Unknown routes", () => {
    it("returns 404 for unknown paths", async () => {
      const res = await request(app).get("/api/nonexistent");
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Route not found");
    });
  });
});
```

Key changes from original:
- Removed the polling-based "eventually reaches completed" test (needs real Redis)
- Added tests for the internal status endpoint
- Added tests that simulate worker completion via internal endpoint
- Tests verify the full status flow without needing a running worker

- [ ] **Step 2: Run all tests**

Run: `npx vitest run`
Expected: all tests pass

- [ ] **Step 3: Commit**

```bash
git add src/__tests__/api.test.ts
git commit -m "test: update API tests for BullMQ architecture with internal endpoint tests"
```

---

### Task 12: Update README with architecture documentation

**Files:**
- Create: `README.md` (or modify existing if present)

- [ ] **Step 1: Write the README**

Write to `README.md`:
````markdown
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
````

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: add comprehensive README with architecture and trade-offs"
```

---

### Task 13: Final verification — full build and test

**Files:** None (verification only)

- [ ] **Step 1: Run TypeScript compilation**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 2: Run all tests**

Run: `npx vitest run`
Expected: all tests pass

- [ ] **Step 3: Verify Docker build works**

Run: `docker compose build`
Expected: builds successfully without errors

- [ ] **Step 4: Final commit if any fixes were needed**

```bash
git add -A
git commit -m "chore: final fixes for build and test verification"
```

If no fixes were needed, skip this step.
