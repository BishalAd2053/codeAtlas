import { UserService } from "../services/user-service.js";
import { validateEmail } from "../utils/validation.js";

const service = new UserService();

export function registerUserRoutes(app: { routes: string[] }): void {
  app.routes.push("GET /users");
  app.routes.push("POST /users");
}

export function createUserHandler(body: { email: string; name: string }): {
  ok: boolean;
  error?: string;
} {
  if (!validateEmail(body.email)) {
    return { ok: false, error: "invalid email" };
  }
  service.createUser(body.name, body.email);
  return { ok: true };
}

export function listUsersHandler(): { users: string[] } {
  return { users: service.listUsers().map((u) => u.name) };
}
