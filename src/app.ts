import express, { Request, Response } from "express";
import cors from "cors";
import { resolve } from "path";
import { errorHandler } from "./middleware/errorHandler.js";
import { uploadHandler } from "./controllers/uploadController.js";
import { jobHandler } from "./controllers/jobController.js";
import { downloadHandler } from "./controllers/downloadController.js";
import { internalStatusHandler } from "./controllers/internalController.js";

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(resolve("src/public")));

app.get("/", (_req: Request, res: Response) => {
  res.redirect("/index.html");
});

app.get("/api/health", (_req: Request, res: Response) => {
  res.status(200).json({ status: "ok", uptime: process.uptime() });
});

app.post("/api/upload", uploadHandler);
app.get("/api/jobs/:jobId/status", jobHandler);
app.get("/api/download/:jobId", downloadHandler);
app.post("/api/internal/jobs/:jobId/status", internalStatusHandler);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "Route not found" });
});

app.use(errorHandler);

export default app;
