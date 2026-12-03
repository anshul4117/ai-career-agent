import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { AdminGuard } from "./admin.guard";

describe("AdminGuard", () => {
  const originalAdminKey = process.env.ADMIN_API_KEY;
  const originalAdminEmails = process.env.ADMIN_EMAILS;

  afterEach(() => {
    if (originalAdminKey === undefined) delete process.env.ADMIN_API_KEY;
    else process.env.ADMIN_API_KEY = originalAdminKey;

    if (originalAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = originalAdminEmails;
  });

  function mockContext(headers: Record<string, string>, email?: string) {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          headers,
          ip: "127.0.0.1",
          ...(email ? { user: { email } } : {}),
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it("rejects hardcoded dev-admin-key when ADMIN_API_KEY is unset", () => {
    delete process.env.ADMIN_API_KEY;
    const guard = new AdminGuard();

    expect(() =>
      guard.canActivate(mockContext({ "x-admin-key": "dev-admin-key" })),
    ).toThrow(ForbiddenException);
  });

  it("allows valid configured ADMIN_API_KEY", () => {
    process.env.ADMIN_API_KEY = "super-strong-admin-key-1234";
    const guard = new AdminGuard();

    expect(
      guard.canActivate(
        mockContext({ "x-admin-key": "super-strong-admin-key-1234" }),
      ),
    ).toBe(true);
  });

  it("rejects invalid x-admin-key", () => {
    process.env.ADMIN_API_KEY = "super-strong-admin-key-1234";
    const guard = new AdminGuard();

    expect(() =>
      guard.canActivate(mockContext({ "x-admin-key": "wrong-key" })),
    ).toThrow(ForbiddenException);
  });
});
