#![cfg(test)]

//! Tests for the smart account's policy-signer attach/invoke contract,
//! including the WASM-upgrade case (#963).
//!
//! `MockPolicy` stands in for a policy contract whose implementation can
//! change UNDER THE SAME ADDRESS: `MODE` in instance storage selects the
//! decision `authorize` returns, and `set_mode` flips it. That is the
//! observable difference a WASM upgrade at the same address produces — the
//! account must consult whatever the policy decides NOW, not what it decided
//! (or was) when the signer was attached. Soroban resolves a contract's
//! executable per invocation by design (the host keeps no address→wasm
//! cache), so what this suite pins down is the account-side contract: the
//! signer list stores addresses only, and `invoke_gated` re-invokes
//! `authorize` live on every call.

extern crate std;

use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::Address as _,
    Address, Env,
};

use crate::{AccountError, SmartAccount, SmartAccountClient};

// ----- Mock policy: authorize reads a mode flag; set_mode flips it. -----

const MODE_ALLOW: u32 = 1;
const MODE_DENY: u32 = 2;

#[contract]
struct MockPolicy;

#[contractimpl]
impl MockPolicy {
    pub fn __constructor(env: Env, mode: u32) {
        env.storage().instance().set(&symbol_short!("MODE"), &mode);
    }

    /// The entrypoint the account calls. `account` is the invoking smart
    /// account's address, passed through so the policy can scope decisions.
    pub fn authorize(env: Env, account: Address) -> bool {
        // Record the last consulted account for assertions.
        env.storage()
            .instance()
            .set(&symbol_short!("ACCT"), &account);
        let mode: u32 = env.storage()
            .instance()
            .get(&symbol_short!("MODE"))
            .unwrap();
        mode == MODE_ALLOW
    }

    /// Stands in for upgrading this contract's WASM at the same address:
    /// entrypoints are unchanged, the decision logic is not.
    pub fn set_mode(env: Env, mode: u32) {
        env.storage().instance().set(&symbol_short!("MODE"), &mode);
    }

    pub fn last_account(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&symbol_short!("ACCT"))
            .unwrap()
    }
}

// ----- Fixtures -----

struct Fixture {
    env: Env,
    account: SmartAccountClient<'static>,
    account_address: Address,
    policy: Address,
    policy_client: MockPolicyClient<'static>,
}

fn setup(policy_mode: u32) -> Fixture {
    let env = Env::default();
    env.mock_all_auths();

    let owner = Address::generate(&env);
    let account_address = env.register(SmartAccount, (owner,));
    let account = SmartAccountClient::new(&env, &account_address);

    let policy = env.register(MockPolicy, (policy_mode,));
    let policy_client = MockPolicyClient::new(&env, &policy);

    Fixture {
        env,
        account,
        account_address,
        policy,
        policy_client,
    }
}

fn attach(fx: &Fixture) {
    fx.account.add_policy_signer(&fx.policy);
}

// ----- Tests -----

#[test]
fn invoke_gated_allows_when_the_policy_authorizes() {
    let fx = setup(MODE_ALLOW);
    attach(&fx);

    // Happy path: one attached, authorizing policy → op runs, count returned.
    assert_eq!(fx.account.invoke_gated(), 1);
    // The policy was consulted with THIS account's address, live.
    assert_eq!(fx.policy_client.last_account(), fx.account_address);
}

#[test]
fn invoke_gated_rejects_when_the_policy_denies() {
    let fx = setup(MODE_DENY);
    attach(&fx);

    let res = fx.account.try_invoke_gated();
    assert_eq!(
        res,
        Err(Ok(soroban_sdk::Error::from_contract_error(
            AccountError::Unauthorized as u32
        )))
    );
}

/// #963: the policy's WASM is upgraded (new implementation, same address)
/// AFTER the signer was attached but BEFORE the operation is invoked. The
/// account must run the NEW logic — here, v2 denies where v1 allowed — not a
/// cached allow decision or a stale reference to the old implementation.
#[test]
fn invoke_gated_uses_the_policy_implementation_current_at_invoke_time() {
    let fx = setup(MODE_ALLOW);
    attach(&fx);

    // v1 behavior: authorizes.
    assert_eq!(fx.account.invoke_gated(), 1);

    // "Upgrade": same address, new decision logic (v2 denies).
    fx.policy_client.set_mode(&MODE_DENY);

    // The very next gated op must see the upgrade — no cached allow.
    let res = fx.account.try_invoke_gated();
    assert_eq!(
        res,
        Err(Ok(soroban_sdk::Error::from_contract_error(
            AccountError::Unauthorized as u32
        )))
    );

    // And the reverse direction: an upgrade that RELAXES a deny is honored
    // too — the account never pins the attach-time decision in either
    // direction.
    let fx2 = setup(MODE_DENY);
    attach(&fx2);
    fx2.policy_client.set_mode(&MODE_ALLOW);
    assert_eq!(fx2.account.invoke_gated(), 1);
}

#[test]
fn invoke_gated_requires_every_attached_policy_to_authorize() {
    let fx = setup(MODE_ALLOW);
    attach(&fx);

    // A second policy that denies must veto the whole operation — attaching
    // an authorizing policy first cannot launder a later denial.
    let deny_policy = fx.env.register(MockPolicy, (MODE_DENY,));
    fx.account.add_policy_signer(&deny_policy);

    let res = fx.account.try_invoke_gated();
    assert_eq!(
        res,
        Err(Ok(soroban_sdk::Error::from_contract_error(
            AccountError::Unauthorized as u32
        )))
    );
}

#[test]
fn invoke_gated_with_no_policy_signers_is_rejected() {
    let fx = setup(MODE_ALLOW);

    let res = fx.account.try_invoke_gated();
    assert_eq!(
        res,
        Err(Ok(soroban_sdk::Error::from_contract_error(
            AccountError::NoPolicySigner as u32
        )))
    );
}

#[test]
fn add_policy_signer_is_idempotent_and_remove_detaches() {
    let fx = setup(MODE_ALLOW);
    attach(&fx);
    attach(&fx); // duplicate attach must not double-consult

    assert_eq!(fx.account.policy_signers().len(), 1);
    assert_eq!(fx.account.invoke_gated(), 1);

    // Detach the only policy: the gated op now has no gate and is rejected
    // outright rather than silently running ungated.
    fx.account.remove_policy_signer(&fx.policy);
    assert_eq!(fx.account.policy_signers().len(), 0);
    let res = fx.account.try_invoke_gated();
    assert_eq!(
        res,
        Err(Ok(soroban_sdk::Error::from_contract_error(
            AccountError::NoPolicySigner as u32
        )))
    );
}

#[test]
fn removing_a_denying_policy_unblocks_the_operation() {
    let fx = setup(MODE_ALLOW);
    attach(&fx);
    let deny_policy = fx.env.register(MockPolicy, (MODE_DENY,));
    fx.account.add_policy_signer(&deny_policy);

    // Denied while both are attached.
    assert!(fx.account.try_invoke_gated().is_err());

    // After detaching the denier, the remaining authorizer lets it through.
    fx.account.remove_policy_signer(&deny_policy);
    assert_eq!(fx.account.invoke_gated(), 1);
}
