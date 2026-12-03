import "dotenv/config";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import * as crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import { AppModule } from "./app.module";

const isProduction = process.env.NODE_ENV === "production";

// Validate mandatory environment variables in production
if (isProduction) {
  if (!process.env.JWT_ACCESS_SECRET && !process.env.JWT_SECRET) {
    throw new Error("FATAL: JWT_ACCESS_SECRET is required in production");
  }
  if (!process.env.JWT_REFRESH_SECRET) {
    throw new Error("FATAL: JWT_REFRESH_SECRET is required in production");
  }
  if (!process.env.ADMIN_API_KEY?.trim()) {
    throw new Error("FATAL: ADMIN_API_KEY is required in production");
  }
}

function resolveAllowedOrigins(): Set<string> {
  const configuredOrigins = (
    process.env.CORS_ORIGIN ||
    process.env.FRONTEND_URL ||
    (isProduction ? "" : "http://localhost:3000")
  )
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter((origin) => Boolean(origin) && origin !== "*");

  return new Set(configuredOrigins);
}

function isOriginTrusted(origin: string, allowedOrigins: Set<string>): boolean {
  const normalized = origin.replace(/\/+$/, "");
  if (allowedOrigins.has(normalized)) {
    return true;
  }

  if (
    !isProduction &&
    (/^http:\/\/localhost(:\d+)?$/.test(normalized) ||
      /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(normalized))
  ) {
    return true;
  }

  return false;
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(cookieParser());

  // Apply documented /api/v1 prefix
  app.setGlobalPrefix("api/v1");

  const allowedOrigins = resolveAllowedOrigins();

  // CSRF protection for cookie-authenticated state-changing browser requests
  const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      return next();
    }

    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    const hasSessionCookies = Boolean(
      cookies["aca-access-token"] || cookies["aca-refresh-token"],
    );
    const hasExplicitHeaderAuth = Boolean(
      req.headers.authorization || req.headers["x-admin-key"],
    );

    if (!hasSessionCookies || hasExplicitHeaderAuth) {
      return next();
    }

    // 1. Validate Origin / Referer against explicit trusted origin allowlist
    const originHeader = req.headers.origin;
    const refererHeader = req.headers.referer;
    let requestOrigin: string | null = null;

    if (typeof originHeader === "string" && originHeader.trim()) {
      requestOrigin = originHeader.trim();
    } else if (typeof refererHeader === "string" && refererHeader.trim()) {
      try {
        requestOrigin = new URL(refererHeader).origin;
      } catch {
        return res
          .status(403)
          .json({ statusCode: 403, message: "Invalid Referer header" });
      }
    }

    if (requestOrigin && !isOriginTrusted(requestOrigin, allowedOrigins)) {
      return res
        .status(403)
        .json({ statusCode: 403, message: "Cross-site origin rejected" });
    }

    // 2. Enforce double-submit CSRF token when CSRF cookie is present (skip initial login/register)
    const isAuthBootstrapRoute =
      req.path === "/api/v1/auth/login" || req.path === "/api/v1/auth/register";
    const csrfCookie = cookies["aca-csrf-token"];
    const csrfHeader = req.headers["x-csrf-token"];

    if (!isAuthBootstrapRoute && csrfCookie) {
      if (
        typeof csrfHeader !== "string" ||
        !safeTimingEqual(csrfHeader, csrfCookie)
      ) {
        return res
          .status(403)
          .json({ statusCode: 403, message: "Invalid or missing CSRF token" });
      }
    }

    return next();
  });

  // Configure CORS with strict explicit origin allowlist (never wildcard with credentials)
  app.enableCors({
    origin: (origin, callback) => {
      // Allow non-browser / server-to-server requests with no Origin header
      if (!origin) {
        return callback(null, true);
      }

      if (isOriginTrusted(origin, allowedOrigins)) {
        return callback(null, true);
      }

      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Accept", "X-CSRF-Token"],
    exposedHeaders: ["X-CSRF-Token"],
  });

  // Enable global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 4000;
  await app.listen(port, "0.0.0.0");
}
bootstrap();
