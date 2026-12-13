import "reflect-metadata";
import {
  REFRESH_COOKIE_PATH,
  REFRESH_COOKIE_NAME,
  refreshCookieOptions,
  sessionCookieOptions,
} from "./session-cookie";

/**
 * The refresh cookie must be sent by browsers to every endpoint that reads
 * it: POST /api/auth/refresh AND POST /api/auth/logout (logout revokes the
 * session server-side from the refresh cookie). A cookie Path is sent when
 * the request path has the cookie path as a prefix.
 */
describe("session-cookie — refresh cookie path", () => {
  it("covers both /api/auth/refresh and /api/auth/logout", () => {
    expect("/api/auth/refresh".startsWith(REFRESH_COOKIE_PATH)).toBe(true);
    expect("/api/auth/logout".startsWith(REFRESH_COOKIE_PATH)).toBe(true);
  });

  it("refreshCookieOptions uses the shared auth path", () => {
    const opts = refreshCookieOptions(new Date());
    expect(opts.path).toBe(REFRESH_COOKIE_PATH);
    expect(opts.httpOnly).toBe(true);
  });

  it("session cookie stays scoped to /", () => {
    expect(sessionCookieOptions().path).toBe("/");
  });

  it("cookie names are stable", () => {
    expect(REFRESH_COOKIE_NAME).toBe("refresh_token");
  });
});
