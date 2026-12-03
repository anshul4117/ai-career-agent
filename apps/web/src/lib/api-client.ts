/**
 * Lightweight API client for the NestJS backend.
 * Automatically attaches cookies on every request (credentials: "include").
 */

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly data?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

let activeRefreshPromise: Promise<boolean> | null = null;
let cachedCsrfToken: string | null = null;

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

function captureCsrfHeader(res: Response) {
  const token = res.headers?.get?.("x-csrf-token");
  if (token) {
    cachedCsrfToken = token;
  }
}

async function ensureCsrfToken(): Promise<string | null> {
  const fromCookie = readCookie("aca-csrf-token");
  if (fromCookie) {
    cachedCsrfToken = fromCookie;
    return fromCookie;
  }
  if (cachedCsrfToken) {
    return cachedCsrfToken;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const res = await fetch(`${API_BASE}/auth/csrf`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    captureCsrfHeader(res);
    if (res.ok) {
      const body = (await res.json()) as { csrfToken?: string };
      if (body?.csrfToken) {
        cachedCsrfToken = body.csrfToken;
      }
    }
  } catch {
    // Best effort; fallback to Origin check on server
  }
  return cachedCsrfToken;
}

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

async function executeSilentRefresh(): Promise<boolean> {
  // If running in browser and no session indicator cookie exists, avoid sending 401 refresh request
  if (
    typeof document !== "undefined" &&
    !document.cookie.includes("aca-session=")
  ) {
    return false;
  }

  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    try {
      const csrfToken = await ensureCsrfToken();
      const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
        },
        body: JSON.stringify({}),
      });
      captureCsrfHeader(refreshRes);
      return refreshRes.ok;
    } catch {
      return false;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  isRetry = false,
): Promise<T> {
  const url = `${API_BASE}${path}`;
  const method = (init.method || "GET").toUpperCase();
  const isAuthBootstrap =
    path.startsWith("/auth/login") || path.startsWith("/auth/register");
  const csrfToken =
    MUTATION_METHODS.has(method) && !isAuthBootstrap
      ? await ensureCsrfToken()
      : null;

  const res = await fetch(url, {
    ...init,
    credentials: "include", // always send/receive cookies
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...(init.headers ?? {}),
    },
  });
  captureCsrfHeader(res);

  if (!res.ok) {
    // If unauthorized and not already retrying, attempt silent refresh via HttpOnly refresh cookie
    if (
      res.status === 401 &&
      !isRetry &&
      !path.startsWith("/auth/login") &&
      !path.startsWith("/auth/register") &&
      !path.startsWith("/auth/refresh") &&
      !path.startsWith("/auth/logout")
    ) {
      const refreshed = await executeSilentRefresh();
      if (refreshed) {
        return request<T>(path, init, true);
      }
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    const rawMessage = (data as { message?: string | string[] })?.message;
    const message =
      (Array.isArray(rawMessage) ? rawMessage.join(", ") : rawMessage) ??
      res.statusText ??
      "Request failed";
    throw new ApiError(res.status, message, data);
  }

  // 204 No Content
  if (res.status === 204) return undefined as T;

  return res.json() as Promise<T>;
}

export const apiClient = {
  get: <T>(path: string, init?: RequestInit) =>
    request<T>(path, { ...init, method: "GET" }),

  post: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: "POST",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  put: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: "PUT",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  patch: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: "PATCH",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  delete: <T>(path: string, init?: RequestInit) =>
    request<T>(path, { ...init, method: "DELETE" }),

  upload: async <T>(
    path: string,
    formData: FormData,
    init?: RequestInit,
    isRetry = false,
  ): Promise<T> => {
    const url = `${API_BASE}${path}`;
    const csrfToken = await ensureCsrfToken();
    const res = await fetch(url, {
      ...init,
      method: "POST",
      credentials: "include",
      body: formData,
      headers: {
        Accept: "application/json",
        ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
        ...(init?.headers ?? {}),
      },
    });
    captureCsrfHeader(res);

    if (!res.ok) {
      if (res.status === 401 && !isRetry) {
        const refreshed = await executeSilentRefresh();
        if (refreshed) {
          return apiClient.upload<T>(path, formData, init, true);
        }
      }

      let data: unknown;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      const rawMessage = (data as { message?: string | string[] })?.message;
      const message =
        (Array.isArray(rawMessage) ? rawMessage.join(", ") : rawMessage) ??
        res.statusText ??
        "Upload failed";
      throw new ApiError(res.status, message, data);
    }

    return res.json() as Promise<T>;
  },
};
