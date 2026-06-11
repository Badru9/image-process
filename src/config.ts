export const config = {
  port: parseInt(process.env.PORT || "4000", 10),
  redisUrl: process.env.REDIS_URL || "redis://localhost:6379",
  apiUrl: process.env.API_URL || "http://localhost:4000",
  uploadsDir: "./public/uploads",
} as const;
