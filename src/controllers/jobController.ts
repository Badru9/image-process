import { Request, Response } from "express";
import { jobService } from "../services/jobService.js";

const jobHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const { jobId } = req.params;

    if (!jobId || typeof jobId !== "string") {
      res.status(400).json({ error: "Job ID is required" });
      return;
    }

    const job = jobService.getJob(jobId);

    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const base = { job_id: job.id, status: job.status };

    if (job.status === "completed") {
      res.status(200).json({
        ...base,
        download_url: `/api/download/${job.id}`,
      });
      return;
    }

    if (job.status === "failed") {
      res.status(200).json({
        ...base,
        error: job.error || "Processing failed",
      });
      return;
    }

    // pending or processing
    res.status(200).json(base);
  } catch (error) {
    console.error("Job status error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

export { jobHandler };
