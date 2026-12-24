import pg from "pg";
import { portFromEnv, startService } from "@vellar/service-kit";
import { buildPermissionServer } from "./server";

export { configFromEnv, DEFAULTS, type PermissionServiceRuntimeConfig } from "./config";
export {
  computeEffectivePermissionScope,
  hasEffectiveCapability,
  type ComputeEffectiveScopeOptions,
  type EffectivePermissionScope,
  type GrantMergePolicy,
} from "./grant-scope-intersection";
export { OriginPermissionCache } from "./origin-permission-cache";
export {
  InMemoryTokenCache,
  RevocationCascadeManager,
  RevocationError,
  type CreateGrantInput,
  type DerivedSessionToken,
  type IssueSessionTokenOptions,
  type PermissionGrantRecord,
  type RevocationCascadeOptions,
  type RevocationCascadeResult,
  type RevocationErrorCode,
  type TokenCache,
  type TokenInvalidReason,
  type TokenValidationResult,
} from "./revocation-cascade";
export { buildPermissionServer, type PermissionServiceDeps } from "./server";
export { normalizeOrigin, hasCapability } from "@vellar/provider-sdk";

const databaseUrl = process.env.DATABASE_URL;
let dbCheck: (() => Promise<boolean>) | undefined;

if (databaseUrl) {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  dbCheck = async () => {
    try {
      const client = await pool.connect();
      client.release();
      return true;
    } catch {
      return false;
    }
  };
}

const server = buildPermissionServer({ dbCheck });

if (process.env.NODE_ENV !== "test") {
  const port = portFromEnv("PERMISSION_SERVICE_PORT", 4006);
  await startService(server, { port });
}
