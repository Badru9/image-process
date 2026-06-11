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
