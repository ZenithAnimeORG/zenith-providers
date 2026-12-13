import type { ProviderStatusInfo, ProviderTestResult } from "@zenith-anime/sdk";

export async function runTest(
  fn: () => Promise<{ ok: boolean; message: string; error?: string }>,
): Promise<ProviderTestResult> {
  const start = Date.now();
  try {
    const outcome = await fn();
    const latencyMs = Date.now() - start;
    if (outcome.ok) {
      return {
        success: true,
        message: outcome.message,
        latencyMs,
      };
    }
    return {
      success: false,
      error: outcome.error || outcome.message,
      message: outcome.message,
      latencyMs,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: message,
      message,
      latencyMs: Date.now() - start,
    };
  }
}

export async function runProbe(
  fn: () => Promise<{
    ok: boolean;
    status?: string;
    details?: Record<string, string>;
    message?: string;
  }>,
): Promise<ProviderStatusInfo> {
  const start = Date.now();
  try {
    const outcome = await fn();
    const latencyMs = Date.now() - start;
    return {
      status: outcome.status ?? (outcome.ok ? "OK" : "ERROR"),
      isOperational: outcome.ok,
      latencyMs,
      ...(outcome.details ? { details: outcome.details } : {}),
      ...(outcome.message ? { message: outcome.message } : {}),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: "ERROR",
      isOperational: false,
      latencyMs: Date.now() - start,
      message,
    };
  }
}
