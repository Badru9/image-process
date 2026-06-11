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
