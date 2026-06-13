import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import request from "supertest";

// ── Mock BullMQ before importing app (avoids Redis connection) ───────────────
const { mockAdd } = vi.hoisted(() => {
  const mockAdd = vi.fn().mockResolvedValue({ id: "mock-job-1" });
  return { mockAdd };
});
vi.mock("bullmq", () => {
  return {
    Queue: class MockQueue {
      add = mockAdd;
      close = vi.fn().mockResolvedValue(undefined);
    },
  };
});

// ── Mock fs/promises.writeFile (used by upload to save temp file) ───────────
vi.mock("fs/promises", async () => {
  const actual = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  return {
    ...actual,
    writeFile: vi.fn().mockResolvedValue(undefined),
  };
});

import app from "../app.js";
import { jobService } from "../services/jobService.js";

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Minimal valid 1x1 JPEG */
function makeMinimalJpeg(): Buffer {
  return Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsL" +
      "DBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/" +
      "2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy" +
      "MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QA" +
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
  beforeEach(() => {
    mockAdd.mockClear();
  });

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

      // Verify BullMQ queue.add was called
      expect(mockAdd).toHaveBeenCalledWith("process-image", expect.objectContaining({
        jobId: res.body.job_id,
      }));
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
