import dotenv from "dotenv";
dotenv.config();

import { createImageWorker } from "./worker/imageProcessor.js";

const worker = createImageWorker();

function shutdown(signal: string): void {
  console.log(`\n${signal} received — shutting down worker gracefully`);
  worker.close().then(() => {
    console.log("Worker closed.");
    process.exit(0);
  });
  setTimeout(() => {
    console.error("Shutdown timed out — forcing exit");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("unhandledRejection", (reason: unknown) => {
  console.error("Unhandled rejection:", reason);
});

process.on("uncaughtException", (error: Error) => {
  console.error("Uncaught exception:", error);
  process.exit(1);
});

console.log("Worker started — listening for image-processing jobs");
