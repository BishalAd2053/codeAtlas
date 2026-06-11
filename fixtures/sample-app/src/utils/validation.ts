const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function validateEmail(email: string): boolean {
  return EMAIL_RE.test(email);
}

export function sanitize(input: string): string {
  return input.replace(/[<>"'&]/g, "").trim();
}
