import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  active: boolean;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: string;
  active: boolean;
}

/** Application users from SSO (D§5.1). Matching key is (idp, idp_subject). */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Upsert on OIDC callback (D§7.1). First sign-in creates the row with
   * VIEW_ONLY (FR-161); repeat sign-ins refresh email/display name from the
   * ID token. last_login_at only advances for active accounts — a rejected
   * deactivated account is not a login.
   */
  async upsertFromIdp(
    idp: 'google' | 'microsoft',
    idpSubject: string,
    email: string,
    displayName: string,
  ): Promise<AuthenticatedUser> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, last_login_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (idp, idp_subject) DO UPDATE SET
         email = EXCLUDED.email,
         display_name = EXCLUDED.display_name,
         updated_at = NOW(),
         last_login_at = CASE WHEN users.active THEN NOW() ELSE users.last_login_at END
       RETURNING id, email, display_name, role, active`,
      [email, displayName, idp, idpSubject],
    );
    const row = res.rows[0] as UserRow;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      active: row.active,
    };
  }

  /** Shallow-merge a preferences patch into users.preferences (FR-176/177). */
  async updatePreferences(id: string, patch: Record<string, unknown>): Promise<unknown> {
    const res = await this.prisma.query(
      `UPDATE users SET preferences = preferences || $2::jsonb, updated_at = NOW()
       WHERE id = $1 RETURNING preferences`,
      [id, JSON.stringify(patch)],
    );
    return (res.rows[0] as { preferences: unknown }).preferences;
  }

  async findById(id: string): Promise<(AuthenticatedUser & { preferences: unknown }) | null> {
    const res = await this.prisma.query(
      'SELECT id, email, display_name, role, active, preferences FROM users WHERE id = $1',
      [id],
    );
    if (res.rowCount === 0) return null;
    const row = res.rows[0] as UserRow & { preferences: unknown };
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      active: row.active,
      preferences: row.preferences,
    };
  }
}
