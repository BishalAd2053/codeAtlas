import { registerUserRoutes } from "./routes/users.js";
import { registerHealthRoutes } from "./routes/health.js";
import { createLogger } from "./utils/logger.js";

const logger = createLogger("app");

export function startServer(port: number): void {
  const app = { routes: [] as string[] };
  registerUserRoutes(app);
  registerHealthRoutes(app);
  logger.info(`listening on ${port}`);
}

startServer(3000);
