import dotenv from "dotenv";
dotenv.config();

import app from "./app.js";
import { config } from "./config.js";

const server = app.listen(config.port, () => {
  console.log(`API server is running on port ${config.port}`);
});

function shutdown(signal: string): void {
  console.log(`\n${signal} received — shutting down gracefully`);
  server.close(() => {
    console.log("All connections closed.");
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
