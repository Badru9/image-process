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
        throw err;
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
