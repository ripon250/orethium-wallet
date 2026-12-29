//! Single-use offline approval for a browser-compatible encrypted Suite 04 backup.
//! The host presents the entire review in a native control and keeps the password
//! out of the WebView. A review never decrypts. A signature is never broadcast.
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{AeadInPlace, Tag},
};
use data_encoding::{BASE64, HEXLOWER};
use orethium_local::{
    CHAIN_ID,
    wallet::{MAX_REPLY, MAX_REQUEST, SEED_BYTES, TransferReview, key_from_seed},
};
use serde::Deserialize;
use serde_json::json;
use sha2::Sha256;
use sha3::{Digest, Sha3_256};
use zeroize::Zeroizing;

const FORMAT: &str = "OTH-LOCAL-2-4";
const AAD: &[u8] = b"orethium-local-1/encrypted-wallet/2/4";
const TOKEN: usize = 64;
const MAX_PASSWORD: usize = 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Vault {
    format: String,
    address: String,
    salt: String,
    iv: String,
    data: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Order {
    format: String,
    chain_id: String,
    from: String,
    nonce: u64,
    action: Action,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Action {
    #[serde(rename = "type")]
    kind: String,
    to: String,
    amount: u64,
    network: String,
    #[serde(default)]
    memo: String,
}

fn decode<const N: usize>(text: &str) -> Option<[u8; N]> {
    if BASE64.encode_len(N) != text.len() {
        return None;
    }
    let raw: [u8; N] = BASE64.decode(text.as_bytes()).ok()?.try_into().ok()?;
    (BASE64.encode(&raw) == text).then_some(raw)
}

pub fn valid_size(pass: usize, len: usize) -> bool {
    if pass == 0 {
        (1..=MAX_REQUEST).contains(&len)
    } else {
        pass <= MAX_PASSWORD && (TOKEN + 1..=TOKEN + MAX_REQUEST).contains(&len)
    }
}

/// With no password, return a 64-byte review token followed by the public
/// UTF-8 review text. Otherwise the token must prefix the unchanged input.
pub fn execute(password: &[u8], input: &[u8]) -> Option<Vec<u8>> {
    if !valid_size(password.len(), input.len()) {
        return None;
    }
    let (approved, payload) = input.split_at(if password.is_empty() { 0 } else { TOKEN });
    let (vault, order): (Vault, Order) = serde_json::from_slice(payload).ok()?;
    if vault.format != FORMAT
        || vault.address != order.from
        || order.format != "OTH-REQUEST-1"
        || order.chain_id != CHAIN_ID
        || order.action.kind != "transfer"
    {
        return None;
    }
    let salt = decode::<16>(&vault.salt)?;
    let iv = decode::<12>(&vault.iv)?;
    let sealed = decode::<{ SEED_BYTES + 16 }>(&vault.data)?;
    let a = order.action;
    let payment = TransferReview {
        network: a.network,
        from: order.from,
        to: a.to,
        amount: a.amount,
        confirmed_sequence: order.nonce.checked_sub(1)?,
        // Offline approval is limited to this exact amount. We have no live
        // balance or spending policy and never present these as network data.
        available: a.amount,
        limit: a.amount,
        memo: a.memo,
    };
    let review = payment.review().ok()?;
    let token = HEXLOWER.encode(
        &Sha3_256::new()
            .chain_update(b"OTH/v1/encrypted-handoff/04\0")
            .chain_update(payload)
            .finalize(),
    );
    if password.is_empty() {
        let text = format!(
            "{}{} OTH\n\nFROM\n{}\n\nRECIPIENT\n{}\n\nNETWORK\n{}\n\nNEXT NONCE  {}\nPUBLIC MEMO  {}\n\nOFFLINE DEVNET · VERIFY NETWORK, NONCE AND FUNDS ON YOUR NODE.",
            token,
            review["displayOTH"].as_str()?,
            payment.from,
            payment.to,
            payment.network,
            order.nonce,
            serde_json::to_string(&payment.memo).ok()?
        );
        return Some(text.into_bytes());
    }
    if approved != token.as_bytes() || std::str::from_utf8(password).is_err() {
        return None;
    }
    let mut key = Zeroizing::new([0u8; 32]);
    pbkdf2::pbkdf2_hmac::<Sha256>(password, &salt, 600_000, &mut key[..]);
    let cipher = Aes256Gcm::new_from_slice(&key[..]).ok()?;
    let mut seed = Zeroizing::new([0u8; SEED_BYTES]);
    seed.copy_from_slice(&sealed[..SEED_BYTES]);
    cipher
        .decrypt_in_place_detached(
            Nonce::from_slice(&iv),
            AAD,
            &mut seed[..],
            Tag::<Aes256Gcm>::from_slice(&sealed[SEED_BYTES..]),
        )
        .ok()?;
    let tx = payment
        .approve(
            &key_from_seed(&seed[..]).ok()?,
            review["reviewId"].as_str()?,
        )
        .ok()?;
    let reply =
        serde_json::to_vec(&json!({"format":"OTH-SIGNED-1","chainId":CHAIN_ID,"txs":[tx]})).ok()?;
    (reply.len() <= MAX_REPLY).then_some(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes_gcm::aead::{AeadCore, AeadInPlace, OsRng, rand_core::RngCore};
    use orethium_local::verify_transaction;

    fn random_bytes<const N: usize>() -> Zeroizing<[u8; N]> {
        let mut bytes = Zeroizing::new([0; N]);
        OsRng.try_fill_bytes(&mut bytes[..]).unwrap();
        bytes
    }

    fn fixture() -> (serde_json::Value, Zeroizing<String>) {
        let password = Zeroizing::new(BASE64.encode(&random_bytes::<24>()[..]));
        let salt = random_bytes::<16>();
        let iv = Aes256Gcm::generate_nonce(&mut OsRng);
        let seed = random_bytes::<SEED_BYTES>();
        let from = key_from_seed(&seed[..]).unwrap().address().unwrap();
        let to = key_from_seed(&random_bytes::<SEED_BYTES>()[..])
            .unwrap()
            .address()
            .unwrap();
        let mut key = Zeroizing::new([0u8; 32]);
        pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt[..], 600_000, &mut key[..]);
        let mut bytes = Zeroizing::new(Vec::with_capacity(SEED_BYTES + 16));
        bytes.extend_from_slice(&seed[..]);
        Aes256Gcm::new_from_slice(&key[..])
            .unwrap()
            .encrypt_in_place(&iv, AAD, &mut *bytes)
            .unwrap();
        let request = json!([{"format": FORMAT,"address":from,"salt":BASE64.encode(&salt[..]),"iv":BASE64.encode(&iv),"data":BASE64.encode(&bytes)},
            {"format":"OTH-REQUEST-1","chainId":CHAIN_ID,"from":from,"nonce":5,
             "action":{"type":"transfer","amount":1_000_029,"network":"1".repeat(64),"memo":"sample","to":to}}]);
        (request, password)
    }
    #[test]
    fn approval_is_bound_to_every_byte_and_both_signatures() {
        let (input, password) = fixture();
        let payload = serde_json::to_vec(&input).unwrap();
        let review = execute(&[], &payload).unwrap();
        assert!(review[TOKEN..].starts_with(b"1.000029 OTH"));
        let mut signed = [&review[..TOKEN], &payload].concat();
        let reply = execute(password.as_bytes(), &signed).unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&reply).unwrap();
        assert_eq!(parsed["format"], "OTH-SIGNED-1");
        assert_eq!(parsed["txs"][0]["nonce"], 5);
        verify_transaction(&parsed["txs"][0]).unwrap();
        let mut incorrect = password.clone();
        incorrect.push('!');
        assert!(execute(incorrect.as_bytes(), &signed).is_none());
        signed.push(b' ');
        assert!(execute(password.as_bytes(), &signed).is_none());
        assert!(execute(password.as_bytes(), &payload).is_none());
    }
    #[test]
    fn rejected_reviews_cannot_select_other_operations_or_keys() {
        let (input, _) = fixture();
        for (path, value) in [
            ("/0/format", json!("OTH-LOCAL-2-3")),
            ("/1/action/type", json!("batch")),
            ("/1/nonce", json!(0)),
            ("/1/chainId", json!("mainnet")),
            ("/1/action/amount", json!(0)),
            ("/1/action/memo", json!("misleading\nAMOUNT")),
            ("/0/data", json!("AA==")),
        ] {
            let mut edit = input.clone();
            *edit.pointer_mut(path).unwrap() = value;
            assert!(execute(&[], &serde_json::to_vec(&edit).unwrap()).is_none());
        }
        let mut edit = input;
        edit[1]["action"]["suite"] = json!(1);
        assert!(execute(&[], &serde_json::to_vec(&edit).unwrap()).is_none());
        assert!(!valid_size(0, MAX_REQUEST + 1));
        assert!(!valid_size(MAX_PASSWORD + 1, 100));
    }
}
