// Client-side checks for account forms. They mirror the API rules (ui/src/auth/accounts.ts, password.ts),
// so a typo is caught before the call; the API still decides.
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

const USERNAME_RE = /^[A-Za-z0-9._@-]{1,64}$/;

export function usernameProblem(username: string): string | null {
  return USERNAME_RE.test(username) ? null : "Username: 1 to 64 letters, digits, . _ - or @.";
}

// Length in characters (code points), as the API counts it.
export function passwordProblem(password: string): string | null {
  const length = Array.from(password).length;
  return length >= PASSWORD_MIN && length <= PASSWORD_MAX
    ? null
    : `Password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`;
}

// The new password and its repeat: the first problem found, or null.
export function newPasswordProblem(password: string, repeat: string): string | null {
  const problem = passwordProblem(password);
  if (problem !== null) return problem;
  return password === repeat ? null : "The two passwords do not match.";
}
