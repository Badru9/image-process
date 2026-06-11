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
  ImageService: class {
    processImage = mockProcessImage;
  },
}));

// Mock BullMQ Worker
let capturedProcessor: ((job: Job<ImageJobData>) => Promise<unknown>) | null = null;
vi.mock("bullmq", () => {
  return {
    Worker: class MockWorker {
      constructor(_name: string, processor: (job: Job<ImageJobData>) => Promise<unknown>) {
        capturedProcessor = processor;
      }
      on = vi.fn();
      close = vi.fn().mockResolvedValue(undefined);
    },
  };
});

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
