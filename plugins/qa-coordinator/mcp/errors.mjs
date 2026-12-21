// Typed provider error taxonomy for qa-coordinator. Zero external dependencies.

export const ERROR_CODES = {
  AUTH_EXPIRED: "AUTH_EXPIRED",
  RATE_LIMITED: "RATE_LIMITED",
  TRANSIENT_NETWORK: "TRANSIENT_NETWORK",
  UNSUPPORTED_CAPABILITY: "UNSUPPORTED_CAPABILITY",
  CONFIG_ERROR: "CONFIG_ERROR",
  NOT_SIGNED_IN: "NOT_SIGNED_IN",
  FAMILY_NOT_ALLOWED: "FAMILY_NOT_ALLOWED",
  PAID_FALLBACK_DISABLED: "PAID_FALLBACK_DISABLED",
  OUTPUT_TRUNCATED: "OUTPUT_TRUNCATED",
};

const AUTH_RE = /\b(401|403|unauthori[sz]ed|auth(?:entication)? expired|invalid api key|token expired|session expired)\b/i;
const RATE_RE = /\b(429|rate[- ]?limit(?:ed)?|too many requests)\b/i;

export function codedError(message, code, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

export function classifyError(err) {
  if (!err) return null;
  if (typeof err.code === "string" && Object.values(ERROR_CODES).includes(err.code)) return err.code;
  if (err.code === "UNSUPPORTED_IMAGES") return ERROR_CODES.UNSUPPORTED_CAPABILITY;
  const status = Number(err.httpStatus || err.status);
  if (status === 401 || status === 403) return ERROR_CODES.AUTH_EXPIRED;
  if (status === 429) return ERROR_CODES.RATE_LIMITED;
  if (status >= 500 && status <= 599) return ERROR_CODES.TRANSIENT_NETWORK;
  const text = `${err.message || ""} ${err.code || ""}`;
  if (AUTH_RE.test(text)) return ERROR_CODES.AUTH_EXPIRED;
  if (RATE_RE.test(text)) return ERROR_CODES.RATE_LIMITED;
  return err.code || null;
}

export function isRetryable(code, err) {
  if (err && err.retryable === false) return false;
  return code === ERROR_CODES.RATE_LIMITED || code === ERROR_CODES.TRANSIENT_NETWORK;
}

export async function withRetries(fn, options = {}) {
  const retries = Number.isFinite(options.retries) ? Math.max(0, options.retries) : 2;
  const backoffMs = Number.isFinite(options.backoffMs) ? Math.max(0, options.backoffMs) : 200;
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let last;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      last = err;
      const code = classifyError(err);
      if (!isRetryable(code, err) || attempt === retries) {
        if (code && !err.code) err.code = code;
        throw err;
      }
      if (backoffMs > 0) await sleep(backoffMs * (attempt + 1));
    }
  }
  throw last;
}
