import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import type { UserRecord, UserRole } from '../types.js';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

export function signAuthToken(user: Pick<UserRecord, 'id' | 'email' | 'name' | 'role'>): string {
  const payload: AuthTokenPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  return jwt.sign(payload, config.JWT_SECRET, {
    expiresIn: config.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, config.JWT_SECRET);
  if (typeof decoded !== 'object' || decoded === null) {
    throw new Error('Invalid token payload');
  }
  const { sub, email, name, role } = decoded as Record<string, unknown>;
  if (
    typeof sub !== 'string' ||
    typeof email !== 'string' ||
    typeof name !== 'string' ||
    (role !== 'fan' && role !== 'admin')
  ) {
    throw new Error('Malformed token claims');
  }
  return { sub, email, name, role };
}
