import { Request, Response } from "express";
import { jobService } from "../services/jobService.js";
import { ImageService } from "../services/imageService.js";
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

      const imageService = new ImageService();

      // Create job and return immediately — process in background
      const job = jobService.createJob({
        fileName: file.originalname,
        fileType: file.mimetype,
        fileSize: file.size,
      });

      // Fire-and-forget: process image after responding
      const jobId = job.id;
      const fileBuffer = file.buffer;

      setTimeout(async () => {
        try {
          jobService.updateJobStatus(jobId, { status: "processing" });
          await imageService.processImage(jobId, fileBuffer);

          const downloadUrl = `/uploads/${jobId}.webp`;
          const processedFilePath = `./public/uploads/${jobId}.webp`;
          jobService.completeJob(jobId, downloadUrl, processedFilePath);
          console.log(`Job ${jobId} completed successfully`);
        } catch (processingError: unknown) {
          const message = processingError instanceof Error ? processingError.message : String(processingError);
          jobService.failJob(jobId, message);
          console.error(`Job ${jobId} failed:`, message);
        }
      }, 0);

      res.status(200).json({ job_id: job.id, status: "pending" });
    } catch (error) {
      console.error("Upload error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  },
];

export { uploadHandler };
