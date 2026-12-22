import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import type { DatabaseAdapter } from "../db/adapter";
import { DEFAULT_CALCULATOR_INPUTS } from "../db/seed";
import { encryptJson, sha256Hex } from "../lib/crypto";
import { AppError } from "../middleware/error.middleware";
import type { AuthenticatedUser, UserRole } from "../types/auth";
import type { AuditService } from "./audit.service";

interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  role: UserRole;
  department: string;
  age_bracket: string;
  masked_code: string;
  mfa_enabled: number;
  created_at: string;
  [key: string]: unknown;
}

interface JwtPayload extends AuthenticatedUser {
  iss: string;
  aud: string;
  iat?: number;
  exp?: number;
}

export interface AuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
  user: AuthenticatedUser;
}

function deriveDisplayName(email: string): string {
  const localPart = email.split("@")[0] || "Employee";
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function toAuthenticatedUser(
  row: DbUserRow,
  mfaVerified: boolean
): AuthenticatedUser {
  return {
    sub: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    department: row.department,
    ageBracket: row.age_bracket,
    maskedCode: row.masked_code,
    mfaVerified,
  };
}

export class AuthService {
  constructor(
    private readonly db: DatabaseAdapter,
    private readonly auditService: AuditService
  ) {}

  private async getSigningKeyVersion(): Promise<number> {
    const keyRow = await this.db.queryOne<{ version: number }>(
      "SELECT version FROM managed_keys WHERE id = $1",
      ["cognito-jwt"]
    );
    return keyRow ? Number(keyRow.version) : 5;
  }

  private async issueTokens(
    user: AuthenticatedUser
  ): Promise<AuthTokenResponse> {
    const keyVersion = await this.getSigningKeyVersion();
    const accessToken = jwt.sign(
      {
        sub: user.sub,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        department: user.department,
        ageBracket: user.ageBracket,
        maskedCode: user.maskedCode,
        mfaVerified: user.mfaVerified,
      },
      env.JWT_ACCESS_SECRET,
      {
        expiresIn: env.JWT_ACCESS_TTL as SignOptions["expiresIn"],
        issuer: "project-retire-api",
        audience: "project-retire-web",
        keyid: `cognito-jwt-v${keyVersion}`,
      }
    );

    const refreshToken = crypto.randomBytes(48).toString("base64url");
    const tokenHash = sha256Hex(refreshToken);
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000
    );

    await this.db.execute(
      `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at, created_at)
       VALUES ($1, $2, $3, $4, NULL, $5)`,
      [
        `rt-${crypto.randomBytes(8).toString("hex")}`,
        user.sub,
        tokenHash,
        expiresAt.toISOString(),
        now.toISOString(),
      ]
    );

    return {
      accessToken,
      refreshToken,
      expiresIn: env.JWT_ACCESS_TTL,
      user,
    };
  }

  async login(input: {
    email: string;
    password: string;
    role?: UserRole;
  }): Promise<AuthTokenResponse> {
    const email = input.email.trim().toLowerCase();
    let row = await this.db.queryOne<DbUserRow>(
      "SELECT * FROM users WHERE email = $1",
      [email]
    );

    if (!row) {
      if (!env.DEMO_AUTO_PROVISION) {
        await this.auditService.append({
          actor: email,
          action: "AUTH_LOGIN_FAILED",
          resource: "cognito.user_pool",
          severity: "Warning",
          outcome: "Blocked",
        });
        throw new AppError(
          401,
          "INVALID_CREDENTIALS",
          "Invalid email or password."
        );
      }

      const assignedRole: UserRole = input.role ?? "employee";
      if (assignedRole === "admin") {
        await this.auditService.append({
          actor: email,
          action: "ADMIN_SELF_PROVISION_BLOCKED",
          resource: "cognito.admin_pool",
          severity: "Critical",
          outcome: "Blocked",
        });
        throw new AppError(
          403,
          "ADMIN_PROVISIONING_FORBIDDEN",
          "System Admin accounts cannot be auto-provisioned. Contact IT Ops."
        );
      }
      const id = `usr-${crypto.randomBytes(6).toString("hex")}`;
      const maskedPrefix = assignedRole === "hr" ? "HR" : "EMP";
      const maskedCode = `${maskedPrefix}-${crypto.randomInt(1000, 9999)}`;
      const displayName = deriveDisplayName(email);
      const passwordHash = await bcrypt.hash(input.password, 10);
      const now = new Date().toISOString();

      await this.db.execute(
        `INSERT INTO users
          (id, email, password_hash, display_name, role, department, age_bracket, masked_code, mfa_enabled, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          email,
          passwordHash,
          displayName,
          assignedRole,
          assignedRole === "hr" ? "HR & Wellness" : "Engineering",
          "30–39",
          maskedCode,
          0,
          now,
        ]
      );

      await this.db.execute(
        `INSERT INTO employee_profiles
          (user_id, assessment_answers_enc, assessment_score, assessment_completed_at, calculator_enc, read_guide_ids_json, completed_action_ids_json, coach_consent, updated_at)
         VALUES ($1, NULL, NULL, NULL, $2, '[]', '[]', 0, $3)`,
        [id, encryptJson(DEFAULT_CALCULATOR_INPUTS), now]
      );

      row = (await this.db.queryOne<DbUserRow>(
        "SELECT * FROM users WHERE id = $1",
        [id]
      ))!;
    } else {
      const validPassword = await bcrypt.compare(
        input.password,
        row.password_hash
      );
      if (!validPassword) {
        await this.auditService.append({
          actor: email,
          action: "AUTH_LOGIN_FAILED",
          resource: "cognito.user_pool",
          severity: "Warning",
          outcome: "Blocked",
        });
        throw new AppError(
          401,
          "INVALID_CREDENTIALS",
          "Invalid email or password."
        );
      }

      if (input.role && input.role !== row.role) {
        await this.auditService.append({
          actor: email,
          action: "RBAC_ROLE_ESCALATION_BLOCKED",
          resource: `cognito.role_claim (${row.role} -> ${input.role})`,
          severity: "Warning",
          outcome: "Blocked",
        });
        throw new AppError(
          403,
          "ROLE_MISMATCH",
          `This account is provisioned for the "${row.role}" workspace, not "${input.role}".`
        );
      }
    }

    const mfaVerified =
      row.role === "admin" ? !env.REQUIRE_ADMIN_MFA_STEP_UP : false;
    const user = toAuthenticatedUser(row, mfaVerified);
    const tokens = await this.issueTokens(user);

    await this.auditService.append({
      actor: user.email,
      action:
        user.role === "admin"
          ? mfaVerified
            ? "MFA_SESSION_VERIFIED"
            : "ADMIN_PASSWORD_VERIFIED_MFA_PENDING"
          : "USER_SESSION_CREATED",
      resource:
        user.role === "admin"
          ? "cognito.admin_pool"
          : `cognito.${user.role}_pool`,
      severity: "Info",
      outcome: "Allowed",
    });

    return tokens;
  }

  async refresh(refreshToken: string): Promise<AuthTokenResponse> {
    const tokenHash = sha256Hex(refreshToken);
    const existing = await this.db.queryOne<{
      id: string;
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
    }>("SELECT * FROM refresh_tokens WHERE token_hash = $1", [tokenHash]);

    if (
      !existing ||
      existing.revoked_at !== null ||
      new Date(existing.expires_at).getTime() <= Date.now()
    ) {
      await this.auditService.append({
        actor: existing?.user_id ?? "unknown_token",
        action: "REFRESH_TOKEN_REJECTED",
        resource: "cognito.refresh_rotation",
        severity: "Warning",
        outcome: "Blocked",
      });
      throw new AppError(
        401,
        "INVALID_REFRESH_TOKEN",
        "Session refresh token is invalid or expired. Please sign in again."
      );
    }

    const userRow = await this.db.queryOne<DbUserRow>(
      "SELECT * FROM users WHERE id = $1",
      [existing.user_id]
    );
    if (!userRow) {
      throw new AppError(401, "USER_NOT_FOUND", "Account no longer exists.");
    }

    await this.db.execute(
      "UPDATE refresh_tokens SET revoked_at = $1 WHERE id = $2",
      [new Date().toISOString(), existing.id]
    );

    const user = toAuthenticatedUser(
      userRow,
      userRow.role === "admin" ? !env.REQUIRE_ADMIN_MFA_STEP_UP : false
    );
    return this.issueTokens(user);
  }

  async logout(refreshToken?: string, actorEmail?: string): Promise<void> {
    if (refreshToken) {
      const tokenHash = sha256Hex(refreshToken);
      await this.db.execute(
        "UPDATE refresh_tokens SET revoked_at = $1 WHERE token_hash = $2 AND revoked_at IS NULL",
        [new Date().toISOString(), tokenHash]
      );
    }
    if (actorEmail) {
      await this.auditService.append({
        actor: actorEmail,
        action: "USER_LOGOUT",
        resource: "cognito.session",
        severity: "Info",
        outcome: "Allowed",
      });
    }
  }

  async verifyMfa(
    userId: string,
    code: string
  ): Promise<{ accessToken: string; user: AuthenticatedUser }> {
    if (!/^\d{6}$/.test(code)) {
      throw new AppError(
        400,
        "INVALID_MFA_CODE",
        "Please provide a valid 6-digit authenticator code."
      );
    }
    const row = await this.db.queryOne<DbUserRow>(
      "SELECT * FROM users WHERE id = $1",
      [userId]
    );
    if (!row) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }
    const user = toAuthenticatedUser(row, true);
    const keyVersion = await this.getSigningKeyVersion();
    const accessToken = jwt.sign(
      { ...user },
      env.JWT_ACCESS_SECRET,
      {
        expiresIn: env.JWT_ACCESS_TTL as SignOptions["expiresIn"],
        issuer: "project-retire-api",
        audience: "project-retire-web",
        keyid: `cognito-jwt-v${keyVersion}`,
      }
    );

    await this.auditService.append({
      actor: user.email,
      action: "MFA_STEP_UP_VERIFIED",
      resource: "cognito.admin_pool",
      severity: "Info",
      outcome: "Allowed",
    });

    return { accessToken, user };
  }

  verifyAccessToken(token: string): AuthenticatedUser {
    try {
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
        issuer: "project-retire-api",
        audience: "project-retire-web",
      }) as JwtPayload;

      return {
        sub: decoded.sub,
        email: decoded.email,
        displayName: decoded.displayName,
        role: decoded.role,
        department: decoded.department,
        ageBracket: decoded.ageBracket,
        maskedCode: decoded.maskedCode,
        mfaVerified: Boolean(decoded.mfaVerified),
      };
    } catch {
      throw new AppError(
        401,
        "INVALID_TOKEN",
        "Access token is missing, invalid, or expired."
      );
    }
  }
}
