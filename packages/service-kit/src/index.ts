import type { FastifyBaseLogger, FastifyInstance } from "fastify";

// Shared bootstrap for services/* (technical-doc.md §6.3). Keeps health
// checks and process lifecycle identical across services without copy-paste.

export {
  registerMetrics,
  metricsRegistry,
  domainMetrics,
  recordOutcome,
  __resetMetricsForTest,
  METRIC_NAMING_CONVENTION,
  validateMetricName,
  assertMetricName,
  lintMetricNames,
  type Outcome,
  type MetricValidationResult,
} from "./metrics";

export { Counter, Gauge } from "prom-client";

export {
  CORRELATION_ID_HEADER,
  REQUEST_ID_HEADER,
  extractCorrelationId,
  ensureCorrelationId,
  registerCorrelationId,
  type CorrelationHeaders,
} from "./correlation";

export {
  resolvePersistencePolicy,
  type PersistenceInputs,
  type PersistenceDecision,
} from "./persistence";

export {
  resolveNetwork,
  NetworkConfigError,
  type Network,
  type NetworkInputs,
} from "./network-config";

export {
  verifySigningKeys,
  probeSigningKeysOnChain,
  signingKeyFromEnv,
  relayerNetwork,
  redactRelayerUrl,
  SigningKeyConfigError,
  SIGNING_KEY_ENV,
  type SigningKeyRole,
  type SigningKeyInput,
  type SigningKeyCheckInputs,
  type SigningKeyReport,
  type ResolvedSigningKey,
  type AccountProbe,
  type OnChainProbeResult,
} from "./signing-keys";

export {
  validatePublicResourceUrl,
  publicBaseUrlFromEnv,
  X402ResourceUrlError,
  type ValidatePublicResourceUrlOptions,
} from "./x402-resource-url";

export {
  withinCeiling,
  createUnavailableBudget,
  budgetLimitsFromEnv,
  type SpendBudget,
  type BudgetLimits,
  type BudgetLine,
  type BudgetNetwork,
  type ConsumeRequest,
  type ConsumeResult,
} from "./budget";

export { createPgSpendBudget, type BudgetDb, type PgBudgetConfig } from "./pg-budget";
export { canonicalPublisher, publisherIdFor, publisherIdHex } from "./publisher";

export {
  applyMigrations,
  assertNoHashCollisions,
  MigrationHashCollisionError,
  type MigrationClient,
} from "./migrations";

export {
  extractTraceContext,
  injectTraceContext,
  withTraceSpan,
  childContext,
  parseTraceparent,
  toW3CTraceId,
  newTraceId,
  newSpanId,
  registerTracing,
  TraceCollector,
  type TraceSpan,
  type TraceContext,
  type TraceHeaderMap,
  type SpanListener,
} from "./tracing";

export {
  createCircuitBreaker,
  circuitBreakerLimitsFromEnv,
  CircuitOpenError,
  type CircuitBreaker,
  type CircuitBreakerOptions,
  type CircuitBreakerLimits,
  type CircuitState,
} from "./circuit-breaker";

export {
  createRpcPool,
  withRpcFailover,
  rpcPoolConfigFromEnv,
  getHealthProbe,
  type RpcPool,
  type RpcPoolOptions,
  type RpcPoolEnv,
  type RpcProbe,
  type RpcProbeResult,
  type RpcEndpointHealth,
} from "./rpc-pool";

export {
  retryWithBackoff,
  retryWithJitter,
  MaxRetriesExceededError,
  RetryAbortedError,
  type RetryOptions,
} from "./retry";

export {
  IdempotencyStore,
  type IdempotencyRecord,
  type IdempotencyLookupResult,
} from "./idempotency-store";

export interface HealthOptions {
  /** Optional readiness probe. When it returns false (or throws), /health AND
   * /ready respond 503 so the orchestrator stops routing traffic — used to
   * surface a degraded persistence layer (security-audit.md M6 / FIX 7). A
   * missing probe keeps the classic always-200 liveness behavior for both
   * routes (existing behavior, unchanged for services that don't pass one). */
  isReady?: () => boolean | Promise<boolean>;
}

async function evaluateReadiness(isReady: HealthOptions["isReady"]): Promise<boolean> {
  if (!isReady) return true;
  try {
    return await isReady();
  } catch {
    return false; // a probe that throws is treated as not-ready
  }
}

export function registerHealth(
  app: FastifyInstance,
  serviceName: string,
  options: HealthOptions = {},
): void {
  // /health: liveness-shaped by default (always 200), but reflects readiness
  // too when isReady is supplied — this is EXISTING behavior, preserved
  // unchanged so a deploy currently relying on it (e.g. a healthCheckPath)
  // doesn't silently start behaving differently.
  app.get("/health", async (_request, reply) => {
    if (!(await evaluateReadiness(options.isReady))) {
      return reply.code(503).send({ status: "unavailable", service: serviceName });
    }
    return { status: "ok", service: serviceName };
  });

  // /ready: readiness ONLY — "can this instance serve dependent work right
  // now?" (security-audit.md M6 / FIX 7 generalized beyond wallet-service).
  // Distinct from /health so callers that specifically want a
  // liveness/readiness split (rather than /health's dual-purpose shape) have
  // a dedicated route. A service with no isReady probe reports ready — there
  // is nothing for it to be not-ready about.
  app.get("/ready", async (_request, reply) => {
    if (!(await evaluateReadiness(options.isReady))) {
      return reply.code(503).send({ status: "not_ready", service: serviceName });
    }
    return { status: "ready", service: serviceName };
  });
}

/**
 * Structured domain-event log (idea.md §13 Logging): one consistent shape for
 * the events the spec calls out (auth, tx lifecycle, policy, verification,
 * cleanup). A single helper means every service logs `event` + context the same
 * way, so log-based queries and dashboards are uniform. This complements the
 * durable `activity_logs` audit trail — logs are for operational search, the
 * audit table is the record of truth.
 */
export function logEvent(
  log: Pick<FastifyBaseLogger, "info">,
  event: string,
  context: Record<string, unknown> = {},
): void {
  log.info({ event, ...context }, event);
}

/**
 * Attempt a database connection, degrading gracefully instead of crashing the
 * whole service when the DB is unreachable (e.g. Postgres not started yet).
 *
 * On success returns the connect thunk's handle. On failure it logs a single
 * actionable line — pointing at the compose command that starts the local DB —
 * and returns `undefined`, signalling the caller to fall back to its in-memory
 * repositories. A missing DB during local dev must not produce a raw
 * ECONNREFUSED stack trace or a crash loop.
 */
export interface WarnLogger {
  warn(message: string): void;
}

export async function tryConnectDb<T>(
  connect: () => Promise<T>,
  options: { databaseUrl: string; log: WarnLogger },
): Promise<T | undefined> {
  try {
    return await connect();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    options.log.warn(
      `Could not connect to Postgres at ${redactDbUrl(options.databaseUrl)} (${reason}). ` +
        "Falling back to IN-MEMORY storage — data will NOT survive a restart. " +
        "Start the local database with: docker compose -f infra/docker/docker-compose.yml up -d",
    );
    return undefined;
  }
}

/** Strip credentials from a Postgres URL so it is safe to log. */
export function redactDbUrl(databaseUrl: string): string {
  try {
    const url = new URL(databaseUrl);
    if (url.password) url.password = "***";
    if (url.username) url.username = "***";
    return url.toString();
  } catch {
    return "the configured database";
  }
}

export interface StartOptions {
  port: number;
  host?: string;
}

/**
 * Start a Fastify app with graceful shutdown on SIGINT/SIGTERM.
 * Exits the process on startup failure — services must not run half-alive.
 */
export async function startService(app: FastifyInstance, options: StartOptions): Promise<void> {
  const host = options.host ?? "0.0.0.0";

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down");
    await app.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  try {
    await app.listen({ port: options.port, host });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

export function portFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`${name} must be a valid port number, got "${raw}"`);
  }
  return port;
}

/**
 * Resolve the bind host (security-audit.md L2/V4/FIX 6). BIND_HOST overrides;
 * otherwise the caller's default. Downstream services default to "127.0.0.1" so
 * they are unreachable except via the gateway's localhost proxy even if the
 * platform doesn't firewall non-$PORT ports; only the gateway defaults to
 * "0.0.0.0". An explicit BIND_HOST (e.g. for a distributed deployment where the
 * gateway reaches services over a private network) still wins.
 */
export function hostFromEnv(defaultHost: string, env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.BIND_HOST;
  return raw && raw.trim() !== "" ? raw.trim() : defaultHost;
}
