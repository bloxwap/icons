import { createHash, timingSafeEqual } from "crypto";

export const sanitizeLogValue = (value: unknown): string => {
  let text: string;
  try {
    text = String(value ?? "");
  } catch {
    text = "[unstringifiable]";
  }
  return text.slice(0, 512).replace(/[\r\n\x00-\x1f\x7f]/g, " ");
};

const getConfiguredAdminSecret = (): string | null => {
  const secret = process.env.ADMIN_AUTH;
  if (typeof secret !== "string") return null;
  const trimmed = secret.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export const verifyAdminAuthorization = (
  authorization: string | undefined,
): { ok: true } | { ok: false; status: 403 | 503; body: string } => {
  const secret = getConfiguredAdminSecret();
  if (!secret) {
    return { ok: false, status: 503, body: "ADMIN AUTH NOT CONFIGURED" };
  }
  if (typeof authorization !== "string") {
    return { ok: false, status: 403, body: "UNAUTHORIZED" };
  }
  const expectedDigest = createHash("sha256").update(`Llama ${secret}`, "utf8").digest();
  const providedDigest = createHash("sha256").update(authorization, "utf8").digest();
  if (!timingSafeEqual(expectedDigest, providedDigest)) {
    return { ok: false, status: 403, body: "UNAUTHORIZED" };
  }
  return { ok: true };
};
