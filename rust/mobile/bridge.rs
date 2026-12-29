//! No long-lived handles or secret output. Each call is either a public
//! review or a single use of an unlocked account. No remote invocation.
mod handoff;
use orethium_local::wallet::{EXPORT_BYTES, MAX_REPLY, MAX_REQUEST, SEED_BYTES, request};
use std::panic::{AssertUnwindSafe, catch_unwind};
use zeroize::{Zeroize, Zeroizing};

fn sizes_ok(secret: usize, bytes: usize) -> bool {
    matches!(secret, 0 | SEED_BYTES | EXPORT_BYTES) && (1..=MAX_REQUEST).contains(&bytes)
}

/// C ABI v1. Success returns the exact number of public UTF-8 bytes written.
/// Failure returns zero. The output is never NUL terminated.
///
/// # Safety
/// A nonzero secret length requires a writable secret buffer of that length.
/// The input must be readable for input_len bytes. Output must be writable for
/// output_len bytes. All buffers must be disjoint and valid for the entire call.
/// The caller owns all buffers and must wipe secret inputs even on early failure.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn oth_wallet_v1(
    secret: *mut u8,
    secret_len: usize,
    input: *const u8,
    input_len: usize,
    output: *mut u8,
    output_len: usize,
) -> usize {
    // SAFETY: the raw pointers obey the ABI contract above.
    unsafe {
        call(
            Mode::Wallet,
            secret,
            secret_len,
            input,
            input_len,
            output,
            output_len,
        )
    }
}

/// C ABI for password-approved encrypted transfers. No key export or broadcast.
///
/// # Safety
/// Same disjoint buffer requirements as oth_wallet_v1. The password is a
/// writable disposable UTF-8 buffer. Empty password means public review.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn oth_handoff_v1(
    password: *mut u8,
    password_len: usize,
    input: *const u8,
    input_len: usize,
    output: *mut u8,
    output_len: usize,
) -> usize {
    // SAFETY: caller owns all disjoint buffers until this call returns.
    unsafe {
        call(
            Mode::Handoff,
            password,
            password_len,
            input,
            input_len,
            output,
            output_len,
        )
    }
}

#[derive(Copy, Clone)]
enum Mode {
    Wallet,
    Handoff,
}
impl Mode {
    fn valid(self, secret: usize, input: usize) -> bool {
        match self {
            Self::Wallet => sizes_ok(secret, input),
            Self::Handoff => handoff::valid_size(secret, input),
        }
    }
    fn run(self, secret: &[u8], input: &[u8]) -> Option<Vec<u8>> {
        match self {
            Self::Wallet => request(secret, input).ok(),
            Self::Handoff => handoff::execute(secret, input),
        }
    }
}

unsafe fn call(
    mode: Mode,
    secret: *mut u8,
    secret_len: usize,
    input: *const u8,
    input_len: usize,
    output: *mut u8,
    output_len: usize,
) -> usize {
    if (secret_len > 0 && secret.is_null())
        || input.is_null()
        || output.is_null()
        || !mode.valid(secret_len, input_len)
        || output_len != MAX_REPLY
    {
        return 0;
    }
    catch_unwind(AssertUnwindSafe(|| {
        let mut unlocked = Zeroizing::new(Vec::new());
        if secret_len != 0 {
            // SAFETY: the FFI contract requires disjoint writable storage.
            let bytes = unsafe { std::slice::from_raw_parts_mut(secret, secret_len) };
            unlocked.extend_from_slice(bytes);
            bytes.zeroize();
        }
        // SAFETY: input is a nonempty, bounded, caller-owned buffer.
        let bytes = unsafe { std::slice::from_raw_parts(input, input_len) };
        let Some(reply) = mode.run(&unlocked, bytes) else {
            return 0;
        };
        if reply.len() > output_len {
            return 0;
        }
        // SAFETY: output has fixed length and never aliases the Rust Vec.
        unsafe { std::ptr::copy_nonoverlapping(reply.as_ptr(), output, reply.len()) };
        reply.len()
    }))
    .unwrap_or(0)
}

#[cfg(feature = "android")]
#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_orethium_wallet_OthWallet_executeNative<'frame>(
    env: jni::EnvUnowned<'frame>,
    _class: jni::objects::JClass<'frame>,
    secret: jni::objects::JByteArray<'frame>,
    input: jni::objects::JByteArray<'frame>,
) -> jni::objects::JByteArray<'frame> {
    java_call(Mode::Wallet, env, secret, input)
}

#[cfg(feature = "android")]
#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_orethium_wallet_OthWallet_handoffNative<'frame>(
    env: jni::EnvUnowned<'frame>,
    _class: jni::objects::JClass<'frame>,
    password: jni::objects::JByteArray<'frame>,
    input: jni::objects::JByteArray<'frame>,
) -> jni::objects::JByteArray<'frame> {
    java_call(Mode::Handoff, env, password, input)
}

#[cfg(feature = "android")]
fn java_call<'frame>(
    mode: Mode,
    mut env: jni::EnvUnowned<'frame>,
    secret: jni::objects::JByteArray<'frame>,
    input: jni::objects::JByteArray<'frame>,
) -> jni::objects::JByteArray<'frame> {
    env.with_env(|scope| -> jni::errors::Result<_> {
        if !mode.valid(secret.len(scope)?, input.len(scope)?) {
            return Ok(jni::objects::JByteArray::default());
        }
        let unlocked = Zeroizing::new(scope.convert_byte_array(&secret)?);
        let bytes = scope.convert_byte_array(&input)?;
        match mode.run(&unlocked, &bytes) {
            Some(reply) => scope.byte_array_from_slice(&reply),
            None => Ok(jni::objects::JByteArray::default()),
        }
    })
    .resolve::<jni::errors::ThrowRuntimeExAndDefault>()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_pointers_and_sizes_never_report_success() {
        let mut secret = [0; SEED_BYTES];
        let mut out = [0; MAX_REPLY];
        let input = br#"{"op":"address"}"#;
        // SAFETY: normal buffers satisfy their bounds. Null input/output and
        // unsupported sizes are rejected before any pointer is dereferenced.
        unsafe {
            assert_eq!(
                oth_wallet_v1(
                    std::ptr::null_mut(),
                    secret.len(),
                    input.as_ptr(),
                    input.len(),
                    out.as_mut_ptr(),
                    out.len()
                ),
                0
            );
            assert_eq!(
                oth_wallet_v1(
                    secret.as_mut_ptr(),
                    secret.len(),
                    input.as_ptr(),
                    input.len(),
                    out.as_mut_ptr(),
                    out.len() - 1
                ),
                0
            );
            assert_eq!(
                oth_wallet_v1(
                    secret.as_mut_ptr(),
                    secret.len(),
                    std::ptr::null(),
                    0,
                    out.as_mut_ptr(),
                    out.len()
                ),
                0
            );
            assert_eq!(
                oth_wallet_v1(
                    secret.as_mut_ptr(),
                    secret.len(),
                    input.as_ptr(),
                    input.len(),
                    std::ptr::null_mut(),
                    out.len()
                ),
                0
            );
        }
    }

    #[test]
    fn invalid_operation_erases_the_supplied_secret() {
        let mut secret = [7; SEED_BYTES];
        let mut out = [0; MAX_REPLY];
        let input = br#"{"op":"send"}"#;
        // SAFETY: all three buffers are separate and provided at exact size.
        let count = unsafe {
            oth_wallet_v1(
                secret.as_mut_ptr(),
                secret.len(),
                input.as_ptr(),
                input.len(),
                out.as_mut_ptr(),
                out.len(),
            )
        };
        assert_eq!(count, 0);
        assert!(secret.iter().all(|&x| x == 0));
    }
}
