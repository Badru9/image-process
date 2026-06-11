export interface FileData {
  fileName: string;
  fileType: string;
  fileSize: number;
}

export interface Job {
  id: string;
  status: "pending" | "processing" | "completed" | "failed";
  progress: number;
  createdAt: Date;
  fileName: string;
  fileType: string;
  fileSize: number;
  downloadUrl?: string;
  processedFilePath?: string;
  completedAt?: Date;
  error?: string;
  failedAt?: Date;
}
