// src/auth/jwt.strategy.ts

import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { PassportStrategy } from '@nestjs/passport';

import {
  ExtractJwt,
  Strategy,
} from 'passport-jwt';

import { PrismaService } from '../prisma/prisma.service';
import { TokenBlacklistService } from './token-blacklist.service';
import { isTemporaryTokenPayload } from './token-kind';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private prisma: PrismaService,
    private tokenBlacklist: TokenBlacklistService,
  ) {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      throw new Error('JWT_SECRET environment variable is required');
    }

    super({
      jwtFromRequest:
        ExtractJwt.fromAuthHeaderAsBearerToken(),

      ignoreExpiration: false,

      secretOrKey: jwtSecret,
    });
  }

  async validate(payload: {
    sub: string;
    email: string;
    role: string;
    jti?: string;
    sid?: string;
    exp: number;
  }) {
    // Odit sekirite n°2 — yon jeton tanporè (2FA / OTP / "pending") pa janm
    // yon jeton konplè. Refize l AVAN nenpòt lekti baz.
    if (isTemporaryTokenPayload(payload)) {
      throw new UnauthorizedException('Token pa valid');
    }

    if (payload.jti && (await this.tokenBlacklist.has(payload.jti))) {
      throw new UnauthorizedException('Token révoqué');
    }

    const user = await this.prisma.user.findUnique({
      where: {
        id: payload.sub,
      },

      include: {
        wallet: true,
        kyc: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException(
        'Token pa valid',
      );
    }

    if (user.isSuspended) {
      throw new UnauthorizedException('Kont ou a sispan. Kontakte sipò.');
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      jti: payload.jti,
      sid: payload.sid,
      exp: payload.exp,

      wallet: user.wallet,

      kyc: user.kyc,
    };
  }
}