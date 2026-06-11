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
