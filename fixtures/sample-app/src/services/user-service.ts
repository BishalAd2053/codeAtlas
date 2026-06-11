import { sanitize } from "../utils/validation.js";

export interface User {
  id: number;
  name: string;
  email: string;
}

export class UserService {
  private users: User[] = [];
  private nextId = 1;

  createUser(name: string, email: string): User {
    const user: User = {
      id: this.nextId++,
      name: sanitize(name),
      email: email.toLowerCase(),
    };
    this.users.push(user);
    return user;
  }

  listUsers(): User[] {
    return [...this.users];
  }

  findByEmail(email: string): User | undefined {
    return this.users.find((u) => u.email === email.toLowerCase());
  }
}
