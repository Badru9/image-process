import sharp from "sharp";
import { resolve } from "path";
import { existsSync, mkdirSync } from "fs";
import { writeFile } from "fs/promises";

// Timeout for the sharp pipeline — prevents hangs on corrupted images
const SHARP_TIMEOUT_MS = 30_000;

class ImageService {
  private uploadsDir: string;

  constructor() {
    this.uploadsDir = resolve("./public/uploads");
    if (!existsSync(this.uploadsDir)) {
      mkdirSync(this.uploadsDir, { recursive: true });
    }
  }

  async processImage(jobId: string, fileBuffer: Buffer): Promise<void> {
    try {
      const processedImage = sharp(fileBuffer, {
        // Fail fast on invalid/truncated images
        failOnError: true,
        // Limit input pixels to prevent decompression bombs (e.g. 100MP)
        limitInputPixels: 100_000_000,
      })
        .resize({ width: 1280, height: 1280, fit: "inside" })
        .jpeg({ quality: 80 })
        .toFormat("webp");

      // Apply a timeout so corrupted images don't hang forever
      const pipeline = processedImage.toBuffer();
      const timeout = new Promise<never>((_, reject) => {
        setTimeout(
          () =>
            reject(
              new Error(
                `Image processing timed out after ${SHARP_TIMEOUT_MS / 1000}s`,
              ),
            ),
          SHARP_TIMEOUT_MS,
        );
      });

      const buffer = await Promise.race([pipeline, timeout]);
      const outputPath = resolve(this.uploadsDir, `${jobId}.webp`);
      await writeFile(outputPath, buffer);
    } catch (error) {
      // Re-throw with a clear message; uploadController catches this
      throw new Error(
        `Failed to process image: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

export { ImageService };
