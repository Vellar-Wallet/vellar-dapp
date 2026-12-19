import { expect, test, type Page } from "@playwright/test";

// e2e: inspect and close account (idea.md §15). Drives the real /cleanup wizard
// with the gateway AND Horizon MOCKED (page.route), so it runs in CI with no
// backend/secrets/funded account. The real Horizon inspection + XDR building +
// merge logic is covered by lifecycle-service's tests + a live manual proof
// (docs/decisions.md 2026-07-16); this spec proves the USER wizard flow:
// inspect → plan review → sign unsigned cleanup step → merge → done.

const OLD_ACCOUNT = "GCMCEGOUVALP2H6LTY7IPUUMSFKDQUMK3SDU5DI7LETNEZZKHRIIALKM";
const DESTINATION = "GDQNY3PBOJOKYZSRMK2S7LHHGWZIUISD4QORETLMXEWXBI7KFZZMKTL3";
const SMART_ACCOUNT = "CAFK7NMQOT7G2SKMREDUII3EOK4APIY54WIK6CVGY72XWFE76YFRDF67";

async function seedSession(page: Page) {
  await page.addInitScript((accountId) => {
    window.localStorage.setItem(
      "vellar.session",
      JSON.stringify({
        accountId,
        network: "testnet",
        connected: true,
        authMethod: "passkey",
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      }),
    );
  }, SMART_ACCOUNT);
}

/** All Horizon tx lookups succeed → the wizard's watcher advances immediately. */
async function mockHorizonSeen(page: Page) {
  await page.route("**/transactions/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ successful: true }),
    });
  });
}

// @ci — fully mocked (no backend/secrets), safe to run in CI.
test.describe("inspect and close account (mocked gateway + Horizon) @ci", () => {
  test.beforeEach(async ({ page }) => {
    await seedSession(page);
    await mockHorizonSeen(page);
  });

  test("full path: blockers → cleanup step → merge → account closed", async ({ page }) => {
    const called = { execute: false, merge: false };
    await page.route("**/lifecycle/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/lifecycle/execute")) called.execute = true;
      if (url.endsWith("/lifecycle/merge")) called.merge = true;
      if (url.endsWith("/lifecycle/plan")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            plan: {
              accountId: OLD_ACCOUNT,
              destination: DESTINATION,
              mergeReady: false,
              estimatedTransactions: 2,
              blockers: [
                {
                  type: "trustline",
                  description: "1 non-zero trustline (USDC)",
                  actionRequired: "Remove the trustline after zeroing its balance",
                },
              ],
            },
          }),
        });
        return;
      }
      if (url.endsWith("/lifecycle/execute")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            steps: [
              {
                title: "Remove trustline",
                description: "Sign this to remove the USDC trustline",
                hash: "cleanuptxhash1",
                xdr: "AAAA...cleanupxdr",
              },
            ],
          }),
        });
        return;
      }
      if (url.endsWith("/lifecycle/merge")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            step: {
              title: "Merge account",
              description: "Sign this to merge and close the account",
              hash: "mergetxhash1",
              xdr: "AAAA...mergexdr",
            },
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/cleanup");

    // Input stage.
    await page.getByPlaceholder("G...", { exact: true }).fill(OLD_ACCOUNT);
    await page.getByPlaceholder(/classic account, not your smart wallet/).fill(DESTINATION);
    await page.getByRole("button", { name: "Inspect account" }).click();

    // Plan stage — the blocker is shown (this stage is stable; it waits for a
    // user click, so it's safe to assert on).
    await expect(page.getByText("Cleanup plan")).toBeVisible();
    await expect(page.getByText("1 non-zero trustline (USDC)")).toBeVisible();
    await expect(page.getByText("Estimated transactions: 2")).toBeVisible();
    await page.getByRole("button", { name: "Start cleanup" }).click();

    // The cleanup + merge step cards are TRANSIENT here: the Horizon mock "sees"
    // each tx instantly, so the wizard auto-advances cleanup → merge → done
    // faster than an assertion can reliably catch the intermediate cards.
    // Assert the terminal state, then that BOTH backend steps were actually
    // invoked — this proves the cleanup step ran (execute) before the merge,
    // deterministically, without racing the transient UI cards.
    await expect(page.getByText(/Account closed/i)).toBeVisible();
    expect(called.execute).toBe(true);
    expect(called.merge).toBe(true);
  });

  test("multi-transaction split: signs EVERY cleanup chunk before merging (FIX C)", async ({
    page,
  }) => {
    // A >100-op account splits cleanup into multiple txs. The wizard must walk
    // ALL chunks, then merge. The old wizard signed only steps[0] and dead-ended
    // at a 409-on-merge; here, reaching "Account closed" proves both chunks were
    // watched (the Horizon mock sees every tx, so getting to merge requires the
    // full walk) and we assert the SECOND chunk's tx was polled.
    const seen = new Set<string>();
    await page.route("**/transactions/**", async (route) => {
      seen.add(new URL(route.request().url()).pathname.split("/").pop() ?? "");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ successful: true }),
      });
    });
    await page.route("**/lifecycle/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/lifecycle/plan")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            plan: {
              accountId: OLD_ACCOUNT,
              destination: DESTINATION,
              mergeReady: false,
              estimatedTransactions: 3,
              blockers: [
                { type: "data", description: "Many data entries", actionRequired: "Delete them" },
              ],
            },
          }),
        });
        return;
      }
      if (url.endsWith("/lifecycle/execute")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            steps: [
              {
                title: "Clean up the account (1/2)",
                description: "Sign chunk 1",
                hash: "chunk1hash",
                xdr: "AAAA...chunk1",
              },
              {
                title: "Clean up the account (2/2)",
                description: "Sign chunk 2",
                hash: "chunk2hash",
                xdr: "AAAA...chunk2",
              },
            ],
          }),
        });
        return;
      }
      if (url.endsWith("/lifecycle/merge")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            step: {
              title: "Merge account",
              description: "Sign this to merge and close",
              hash: "mergehash",
              xdr: "AAAA...merge",
            },
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/cleanup");
    await page.getByPlaceholder("G...", { exact: true }).fill(OLD_ACCOUNT);
    await page.getByPlaceholder(/classic account, not your smart wallet/).fill(DESTINATION);
    await page.getByRole("button", { name: "Inspect account" }).click();
    await expect(page.getByText("Cleanup plan")).toBeVisible();
    await page.getByRole("button", { name: "Start cleanup" }).click();

    // Reaching the terminal state requires walking BOTH cleanup chunks then the
    // merge — the old single-chunk wizard would stall at merge (409) here.
    await expect(page.getByText(/Account closed/i)).toBeVisible();
    // The second chunk's tx was actually watched (not dropped).
    expect(seen.has("chunk2hash")).toBe(true);
    expect(seen.has("mergehash")).toBe(true);
  });

  test("fast path: already merge-ready → straight to merge → closed", async ({ page }) => {
    await page.route("**/lifecycle/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/lifecycle/plan")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            plan: {
              accountId: OLD_ACCOUNT,
              destination: DESTINATION,
              mergeReady: true,
              estimatedTransactions: 1,
              blockers: [],
            },
          }),
        });
        return;
      }
      if (url.endsWith("/lifecycle/merge")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            step: {
              title: "Merge account",
              description: "Sign this to merge and close the account",
              hash: "mergetxhash2",
              xdr: "AAAA...mergexdr2",
            },
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/cleanup");
    await page.getByPlaceholder("G...", { exact: true }).fill(OLD_ACCOUNT);
    await page.getByPlaceholder(/classic account, not your smart wallet/).fill(DESTINATION);
    await page.getByRole("button", { name: "Inspect account" }).click();

    await expect(page.getByText(/Nothing blocks this account/i)).toBeVisible();
    await page.getByRole("button", { name: "Proceed to merge" }).click();

    // With Horizon "seeing" the merge tx instantly the merge card is transient,
    // so assert the terminal outcome (the flow reaching "closed" IS the proof
    // that it went through the merge step).
    await expect(page.getByText(/Account closed/i)).toBeVisible();
  });

  // #473 audit follow-up: the three tests above only exercise the happy
  // path. This covers the failure path the issue's acceptance criteria
  // requires: a plan-stage backend error must surface to the user as a
  // real, readable message rather than a silent hang or a generic crash.
  // `LifecycleApiError` (apps/web/lib/lifecycle.ts) carries the server's
  // own message through unchanged, so the mock's error message is the exact
  // string this assertion checks for.
  test("plan stage: a backend error surfaces to the user, not a silent hang", async ({ page }) => {
    await page.route("**/lifecycle/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/lifecycle/plan")) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Horizon is temporarily unavailable" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/cleanup");
    await page.getByPlaceholder("G...", { exact: true }).fill(OLD_ACCOUNT);
    await page.getByPlaceholder(/classic account, not your smart wallet/).fill(DESTINATION);
    await page.getByRole("button", { name: "Inspect account" }).click();

    // The real server-side error message reaches the user...
    await expect(page.getByText("Horizon is temporarily unavailable")).toBeVisible();
    // ...and the wizard stays at the input stage rather than advancing on a
    // failed inspection or getting stuck on a spinner.
    await expect(page.getByRole("button", { name: "Inspect account" })).toBeEnabled();
    await expect(page.getByText("Cleanup plan")).not.toBeVisible();
  });
});
