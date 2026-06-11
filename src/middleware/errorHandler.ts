import { Request, Response, NextFunction } from "express";

interface AppError extends Error {
  status?: number;
}

const errorHandler = (err: AppError, _req: Request, res: Response, next: NextFunction): void => {
  console.error("Error:", err);

  if (res.headersSent) {
    next(err);
    return;
  }

  const status = err.status || 500;

  res.status(status).json({
    error: err.message || "Internal server error",
  });
};

export { errorHandler };
