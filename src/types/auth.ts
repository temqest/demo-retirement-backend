export type UserRole = "employee" | "hr" | "admin";

export interface AuthenticatedUser {
  sub: string;
  email: string;
  displayName: string;
  role: UserRole;
  department: string;
  ageBracket: string;
  maskedCode: string;
  mfaVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
