/**
 * Extract a human-readable message from either the new uniform API error shape
 * ({ error: { code, message, details } }) or legacy string shape ({ error: "..." }).
 */
export function getApiErrorMessage(data: any, fallback: string): string {
  if (!data) return fallback;
  if (typeof data.error === "string" && data.error.trim().length > 0) {
    return data.error;
  }
  if (data.error && typeof data.error === "object" && typeof data.error.message === "string") {
    return data.error.message;
  }
  if (typeof data.message === "string" && data.message.trim().length > 0) {
    return data.message;
  }
  return fallback;
}
