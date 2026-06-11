import { describe, expect, it } from "vitest";
import { UserService } from "./user-service.js";

describe("UserService", () => {
  it("creates users with sanitized names", () => {
    const svc = new UserService();
    const user = svc.createUser("<b>Ada</b>", "Ada@Example.com");
    expect(user.name).toBe("bAda/b");
    expect(user.email).toBe("ada@example.com");
  });

  it("finds users by email case-insensitively", () => {
    const svc = new UserService();
    svc.createUser("Grace", "grace@example.com");
    expect(svc.findByEmail("GRACE@example.com")?.name).toBe("Grace");
  });
});
