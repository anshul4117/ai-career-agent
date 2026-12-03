import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import * as crypto from "crypto";
import type { Request, Response } from "express";
import { AuthService } from "./auth.service";
import { RegisterDto } from "./dto/register.dto";
import { LoginDto } from "./dto/login.dto";
import { RefreshTokenDto } from "./dto/refresh-token.dto";
import { JwtAuthGuard } from "./guards/jwt-auth.guard";

const isProd = process.env.NODE_ENV === "production";
const sameSiteMode: "none" | "lax" =
  process.env.COOKIE_SAME_SITE === "none" ? "none" : "lax";
const COOKIE_OPTS = {
  httpOnly: true,
  secure: isProd,
  sameSite: sameSiteMode,
  path: "/",
};

const PUBLIC_COOKIE_OPTS = {
  httpOnly: false,
  secure: isProd,
  sameSite: sameSiteMode,
  path: "/",
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // ── CSRF Token ──────────────────────────────────────────────
  @Get("csrf")
  getCsrfToken(@Req() req: Request, @Res() res: Response) {
    const existing = (req?.cookies as Record<string, string> | undefined)?.[
      "aca-csrf-token"
    ];
    const csrfToken = existing || generateCsrfToken();
    res.setHeader?.("X-CSRF-Token", csrfToken);
    res
      .cookie("aca-csrf-token", csrfToken, PUBLIC_COOKIE_OPTS)
      .json({ csrfToken });
  }

  // ── Register ──────────────────────────────────────────────────
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post("register")
  async register(
    @Body() registerDto: RegisterDto,
    @Res() res: Response,
    @Req() req?: Request,
  ) {
    const userAgent = req?.headers?.["user-agent"];
    const ipAddress = req?.ip;
    const metadata =
      userAgent || ipAddress ? { userAgent, ipAddress } : undefined;

    const data = metadata
      ? await this.authService.register(registerDto, metadata)
      : await this.authService.register(registerDto);
    const csrfToken = generateCsrfToken();
    res.setHeader?.("X-CSRF-Token", csrfToken);
    res
      .cookie("aca-access-token", data.accessToken, {
        ...COOKIE_OPTS,
        maxAge: 15 * 60 * 1000, // 15 min
      })
      .cookie("aca-refresh-token", data.refreshToken, {
        ...COOKIE_OPTS,
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      })
      // Keep the public session cookie so the Next.js middleware can see it
      .cookie("aca-session", "active", PUBLIC_COOKIE_OPTS)
      .cookie("aca-csrf-token", csrfToken, PUBLIC_COOKIE_OPTS)
      .cookie(
        "aca-profile-completed",
        (data.user as { profileCompleted?: boolean }).profileCompleted
          ? "true"
          : "false",
        PUBLIC_COOKIE_OPTS,
      )
      .json({ user: data.user });
  }

  // ── Login ─────────────────────────────────────────────────────
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post("login")
  async login(
    @Body() loginDto: LoginDto,
    @Res() res: Response,
    @Req() req?: Request,
  ) {
    const userAgent = req?.headers?.["user-agent"];
    const ipAddress = req?.ip;
    const metadata =
      userAgent || ipAddress ? { userAgent, ipAddress } : undefined;

    const data = metadata
      ? await this.authService.login(loginDto, metadata)
      : await this.authService.login(loginDto);
    const csrfToken = generateCsrfToken();
    res.setHeader?.("X-CSRF-Token", csrfToken);
    res
      .cookie("aca-access-token", data.accessToken, {
        ...COOKIE_OPTS,
        maxAge: 15 * 60 * 1000,
      })
      .cookie("aca-refresh-token", data.refreshToken, {
        ...COOKIE_OPTS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      })
      .cookie("aca-session", "active", PUBLIC_COOKIE_OPTS)
      .cookie("aca-csrf-token", csrfToken, PUBLIC_COOKIE_OPTS)
      .cookie(
        "aca-profile-completed",
        (data.user as { profileCompleted?: boolean }).profileCompleted
          ? "true"
          : "false",
        PUBLIC_COOKIE_OPTS,
      )
      .json({ user: data.user });
  }

  // ── Me ────────────────────────────────────────────────────────
  @UseGuards(JwtAuthGuard)
  @Get("me")
  async me(@Req() req: Request) {
    // req.user is populated by JwtStrategy.validate()
    return { user: req.user };
  }

  // ── Refresh ───────────────────────────────────────────────────
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post("refresh")
  async refresh(
    @Req() req: Request,
    @Body() _body: RefreshTokenDto,
    @Res() res: Response,
  ) {
    // Prefer refresh token from HttpOnly cookie, fall back to body
    const token =
      (req?.cookies as Record<string, string>)?.["aca-refresh-token"] ||
      _body?.refreshToken;

    if (!token) {
      throw new UnauthorizedException("Refresh token missing");
    }

    const userAgent = req?.headers?.["user-agent"];
    const ipAddress = req?.ip;
    const metadata =
      userAgent || ipAddress ? { userAgent, ipAddress } : undefined;

    const data = metadata
      ? await this.authService.refreshFromToken(token, metadata)
      : await this.authService.refreshFromToken(token);

    const csrfToken = generateCsrfToken();
    res.setHeader?.("X-CSRF-Token", csrfToken);
    res
      .cookie("aca-access-token", data.accessToken, {
        ...COOKIE_OPTS,
        maxAge: 15 * 60 * 1000,
      })
      .cookie("aca-session", "active", PUBLIC_COOKIE_OPTS)
      .cookie("aca-csrf-token", csrfToken, PUBLIC_COOKIE_OPTS)
      .cookie(
        "aca-profile-completed",
        (data.user as { profileCompleted?: boolean }).profileCompleted
          ? "true"
          : "false",
        PUBLIC_COOKIE_OPTS,
      );

    // If a new refresh token was minted or rotated, update the HttpOnly refresh cookie
    if (data.refreshToken) {
      res.cookie("aca-refresh-token", data.refreshToken, {
        ...COOKIE_OPTS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
    }

    res.json({ user: data.user });
  }

  // ── Logout ────────────────────────────────────────────────────
  @HttpCode(HttpStatus.OK)
  @Post("logout")
  async logout(@Res() res: Response, @Req() req?: Request) {
    const token =
      (req?.cookies as Record<string, string>)?.["aca-refresh-token"] ||
      (req?.body as Record<string, string>)?.refreshToken;

    if (token) {
      await this.authService.revokeToken(token);
    }

    const clearOpts = { ...COOKIE_OPTS, maxAge: 0 };
    const clearPublicOpts = { ...PUBLIC_COOKIE_OPTS, maxAge: 0 };
    res
      .clearCookie("aca-access-token", clearOpts)
      .clearCookie("aca-refresh-token", clearOpts)
      .cookie("aca-session", "", clearPublicOpts)
      .cookie("aca-csrf-token", "", clearPublicOpts)
      .cookie("aca-profile-completed", "", clearPublicOpts)
      .json({ message: "Logged out successfully" });
  }
}
