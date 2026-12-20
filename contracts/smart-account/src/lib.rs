//! VELA smart account — minimal policy-signer subset.
//!
//! The production account is passkey-kit's deployed smart-wallet wasm (see
//! contracts/README.md); this crate exists so the attach/invoke contract
//! between an account and its policy contracts is unit-testable in this
//! workspace.
//!
//! A policy contract attaches to the account as a SIGNER BY ADDRESS ONLY:
//! the account stores the contract address, never a wasm hash and never a
//! snapshot of the policy's code or decisions. Every gated invocation
//! re-consults each attached policy's `authorize` entrypoint through
//! `env.invoke_contract`, and the Soroban host always resolves the
//! executable CURRENTLY registered at that address — there is no
//! address→code cache to go stale. A policy upgraded to a new WASM hash
//! between `add_policy_signer` and `invoke_gated` is therefore honored
//! live: the account runs whatever logic currently lives at the address,
//! with no cached reference to the old implementation and no authorization
//! decision taken at attach time that could be bypassed by the upgrade
//! (#963).

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, IntoVal,
    Symbol, Val, Vec,
};

#[contract]
pub struct SmartAccount;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Owner,
    /// The attached policy contract addresses — addresses only, by design.
    PolicySigners,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AccountError {
    /// `invoke_gated` ran with no policy signers attached — a gated operation
    /// with no gate is a caller bug, not a free pass.
    NoPolicySigner = 1,
    /// An attached policy's `authorize` returned false.
    Unauthorized = 2,
}

fn load_owner(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Owner)
        .expect("owner initialized in constructor")
}

fn load_signers(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::PolicySigners)
        .unwrap_or_else(|| Vec::new(env))
}

#[contractimpl]
impl SmartAccount {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage()
            .instance()
            .set(&DataKey::PolicySigners, &Vec::<Address>::new(&env));
    }

    /// Attach `policy` — a contract address implementing
    /// `authorize(env, account: Address) -> bool` — as a signer. Idempotent.
    /// Only the ADDRESS is recorded; nothing about the policy's code or
    /// current decision is captured here (#963).
    pub fn add_policy_signer(env: Env, policy: Address) {
        load_owner(&env).require_auth();

        let mut signers = load_signers(&env);
        if !signers.contains(&policy) {
            signers.push_back(policy);
        }
        env.storage()
            .instance()
            .set(&DataKey::PolicySigners, &signers);
    }

    /// Detach a policy signer. Operations gated solely by it are no longer
    /// subject to its authorization.
    pub fn remove_policy_signer(env: Env, policy: Address) {
        load_owner(&env).require_auth();

        let signers = load_signers(&env);
        let mut kept = Vec::<Address>::new(&env);
        for signer in signers.iter() {
            if signer != policy {
                kept.push_back(signer);
            }
        }
        env.storage()
            .instance()
            .set(&DataKey::PolicySigners, &kept);
    }

    /// The attached policy addresses (read-only view).
    pub fn policy_signers(env: Env) -> Vec<Address> {
        load_signers(&env)
    }

    /// Run a policy-gated operation. EVERY attached policy's `authorize`
    /// entrypoint must return true, evaluated during THIS invocation against
    /// the code currently registered at each policy address — a policy
    /// upgraded after it was attached is consulted in its new form, and a
    /// policy whose new logic denies simply denies (#963). Returns the
    /// number of policies consulted.
    pub fn invoke_gated(env: Env) -> u32 {
        let account = env.current_contract_address();
        let policies = load_signers(&env);
        if policies.is_empty() {
            panic_with_error!(&env, AccountError::NoPolicySigner);
        }

        let fn_name = Symbol::new(&env, "authorize");
        let mut consulted = 0u32;
        for policy in policies.iter() {
            let mut args = Vec::<Val>::new(&env);
            args.push_back(account.into_val(&env));
            // Cross-contract call: the host resolves the executable at
            // `policy` at call time — never a cached wasm.
            let authorized: bool = env.invoke_contract(&policy, &fn_name, args);
            consulted += 1;
            if !authorized {
                panic_with_error!(&env, AccountError::Unauthorized);
            }
        }
        consulted
    }
}

#[cfg(test)]
mod test;
