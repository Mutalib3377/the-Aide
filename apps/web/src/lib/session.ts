import { SignJWT, jwtVerify } from "jose";

/** Signed session cookie. Holds only the user id; everything else is read from the database. */
export const SESSION_COOKIE = "aide_session";
export const SESSION_DAYS = 30;

const keyFrom = (secret: string) => new TextEncoder().encode(secret);

export async function signSession(userId: string, secret: string, now = new Date()): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt(Math.floor(now.getTime() / 1000))
    .setExpirationTime(Math.floor(now.getTime() / 1000) + SESSION_DAYS * 86400)
    .setIssuer("aide")
    .sign(keyFrom(secret));
}

export async function verifySession(token: string | undefined, secret: string): Promise<string | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, keyFrom(secret), { issuer: "aide", algorithms: ["HS256"] });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export const sessionCookieOptions = (secure: boolean) => ({
  httpOnly: true,
  secure,
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_DAYS * 86400,
});
