import { createLogger } from "../utils/logger.js";

const logger = createLogger("health");

export function registerHealthRoutes(app: { routes: string[] }): void {
  app.routes.push("GET /health");
  logger.info("health routes registered");
}

export function healthHandler(): { status: string; uptime: number } {
  return { status: "ok", uptime: process.uptime() };
}
