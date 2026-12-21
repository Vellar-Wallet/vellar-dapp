import { describe, expect, it } from "vitest";
import { buildServer, MissingCsrfSecretError, resolveCsrfSecret } from "./server";

describe("resolveCsrfSecret (#744)", () => {
  it("prefers the injected secret", () => {
    expect(resolveCsrfSecret("injected", { CSRF_SECRET: "env" })).toBe("injected");
  });

  it("falls back to CSRF_SECRET from the environment", () => {
    expect(resolveCsrfSecret(undefined, { NODE_ENV: "production", CSRF_SECRET: "env" })).toBe(
      "env",
    );
  });

  it("throws in production when nothing is configured", () => {
    expect(() => resolveCsrfSecret(undefined, { NODE_ENV: "production" })).toThrow(
      MissingCsrfSecretError,
    );
  });

  it("throws when NODE_ENV is unset and CSRF_SECRET is empty", () => {
    expect(() => resolveCsrfSecret(undefined, { CSRF_SECRET: "" })).toThrow(
      MissingCsrfSecretError,
    );
  });

  it("uses a random, non-static secret only under NODE_ENV=test", () => {
    const a = resolveCsrfSecret(undefined, { NODE_ENV: "test" });
    const b = resolveCsrfSecret(undefined, { NODE_ENV: "test" });
    expect(a).not.toBe(b);
    expect(a).not.toContain("default-secret");
  });
});

describe("buildServer boot without a CSRF secret (#744)", () => {
  it("refuses to start in a non-test environment", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.CSRF_SECRET;
    process.env.NODE_ENV = "production";
    delete process.env.CSRF_SECRET;
    try {
      expect(() => buildServer({ logger: false })).toThrow(MissingCsrfSecretError);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevSecret !== undefined) process.env.CSRF_SECRET = prevSecret;
    }
  });
});
