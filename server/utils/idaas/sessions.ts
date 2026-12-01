import prisma from "../prisma/index.js";
import type { SessionClaims } from "../http/index.ts";
import { oauthOnly } from "./config.ts";

async function validOAuthSession(claims: SessionClaims | null) {
  if (!oauthOnly() && claims?.authProvider !== "idaas") return true;
  if (claims?.authProvider !== "idaas" || typeof claims.sid !== "string")
    return false;
  try {
    const session = await prisma.oauth_sessions.findUnique({
      where: { id: claims.sid },
    });
    return Boolean(
      session && session.userId === claims.id && session.expiresAt > new Date()
    );
  } catch {
    return false;
  }
}

export { validOAuthSession };
