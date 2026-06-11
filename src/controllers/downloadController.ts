import { Request, Response } from "express";
import { jobService } from "../services/jobService.js";
import { existsSync, statSync, createReadStream } from "fs";
import { resolve } from "path";

const downloadHandler = async (req: Request, res: Response): Promise<void> => {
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

    if (job.status !== "completed") {
      res.status(400).json({ error: "Job is not completed yet" });
      return;
    }

    const filePath = resolve("./public/uploads", `${jobId}.webp`);

    if (!existsSync(filePath)) {
      res.status(404).json({ error: "Processed file not found" });
      return;
    }

    const fileStat = statSync(filePath);

    res.setHeader("Content-Type", "image/webp");
    res.setHeader("Content-Disposition", `attachment; filename="${job.fileName.split(".")[0]}.webp"`);
    res.setHeader("Content-Length", fileStat.size.toString());

    const fileStream = createReadStream(filePath);
    fileStream.pipe(res);
  } catch (error) {
    console.error("Download error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

export { downloadHandler };
