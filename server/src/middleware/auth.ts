import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import type { UserRole } from '../types/cricket.js';

export interface AuthPayload {
  sub: string;
  role: UserRole;
  name: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        role: UserRole;
        name: string;
        email: string;
      };
    }
  }
}

export function signToken(user: { id: string; role: UserRole; name: string; email: string }): string {
  const payload: AuthPayload = {
    sub: user.id,
    role: user.role,
    name: user.name,
    email: user.email,
  };
  return jwt.sign(payload, env.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    issuer: env.JWT_ISSUER,
  });
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    // Explicit HS256 algorithm allowlist blocks alg:"none" / confusion attacks
    const decoded = jwt.verify(token, env.jwtSecret, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
    }) as AuthPayload;

    if (!decoded.sub || typeof decoded.sub !== 'string') {
      res.status(401).json({ error: 'Invalid token' });
      return;
    }

    req.user = {
      id: decoded.sub,
      role: decoded.role,
      name: decoded.name,
      email: decoded.email,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    next();
    return;
  }
  try {
    const decoded = jwt.verify(token, env.jwtSecret, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
    }) as AuthPayload;
    if (decoded.sub) {
      req.user = {
        id: decoded.sub,
        role: decoded.role,
        name: decoded.name,
        email: decoded.email,
      };
    }
  } catch {
    // Ignore invalid optional token
  }
  next();
}

export function requireRole(role: UserRole) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    try {
      // Double-check role against DB so demoted/revoked admins lose access immediately
      const result = await pool.query<{ role: UserRole }>('SELECT role FROM users WHERE id = $1', [req.user.id]);
      if (result.rowCount === 0) {
        res.status(401).json({ error: 'User not found' });
        return;
      }
      const dbRole = result.rows[0].role;
      req.user.role = dbRole;
      if (dbRole !== role) {
        res.status(403).json({ error: 'Forbidden: insufficient permissions' });
        return;
      }
      next();
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  };
}
