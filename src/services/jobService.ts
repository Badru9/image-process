import { v4 as uuidv4 } from "uuid";
import { resolve } from "path";
import { existsSync, mkdirSync } from "fs";
import { Job, FileData } from "../types/index.js";

class JobService {
  public jobs: Map<string, Job>;
  private uploadsDir: string;

  constructor() {
    this.jobs = new Map<string, Job>();
    this.uploadsDir = resolve("./public/uploads");
    if (!existsSync(this.uploadsDir)) {
      mkdirSync(this.uploadsDir, { recursive: true });
    }
  }

  createJob(fileData: FileData): Job {
    const jobId = uuidv4();
    const job: Job = {
      id: jobId,
      status: "pending",
      progress: 0,
      createdAt: new Date(),
      fileName: fileData.fileName,
      fileType: fileData.fileType,
      fileSize: fileData.fileSize,
    };

    this.jobs.set(jobId, job);
    return job;
  }

  getJob(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  updateJobStatus(id: string, updates: Partial<Job>): void {
    const job = this.jobs.get(id);
    if (job) {
      Object.assign(job, updates);
      this.jobs.set(id, job);
    }
  }

  updateJobProgress(id: string, progress: number): void {
    const job = this.jobs.get(id);
    if (job) {
      job.progress = progress;
      this.jobs.set(id, job);
    }
  }

  completeJob(
    id: string,
    downloadUrl: string,
    processedFilePath: string,
  ): void {
    const job = this.jobs.get(id);
    if (job) {
      job.status = "completed";
      job.progress = 100;
      job.downloadUrl = downloadUrl;
      job.processedFilePath = processedFilePath;
      job.completedAt = new Date();
      this.jobs.set(id, job);
    }
  }

  failJob(id: string, error: string): void {
    const job = this.jobs.get(id);
    if (job) {
      job.status = "failed";
      job.error = error;
      job.failedAt = new Date();
      this.jobs.set(id, job);
    }
  }
}

// Export a singleton so all controllers share the same in-memory job store
const jobService = new JobService();
export { jobService };
