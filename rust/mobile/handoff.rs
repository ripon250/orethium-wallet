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
    wallet::{DeviceOrder, MAX_REPLY, SEED_BYTES, key_from_seed},
};
use serde::Deserialize;
use serde_json::json;
use sha2::Sha256;
use sha3::{Digest, Sha3_256};
use zeroize::Zeroizing;

const FORMAT: &str = "OTH-LOCAL-2-4";
const AAD: &[u8] = b"orethium-local-1/encrypted-wallet/2/4";
const TOKEN: usize = 64;
const MAX_REQUEST: usize = 8192;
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
    // Serde also permits positional arrays for structs. Require the public
    // JSON object shape, then deserialize the original bytes to catch duplicate
    // keys rather than trusting a normalized JSON value.
    let shape: serde_json::Value = serde_json::from_slice(payload).ok()?;
    if !shape[0].is_object()
        || !shape[1].is_object()
        || !shape[1]["action"].is_object()
        || shape[1]["action"]["payments"]
            .as_array()
            .is_some_and(|rows| rows.len() > 64 || rows.iter().any(|row| !row.is_object()))
    {
        return None;
    }
    let (vault, order): (Vault, DeviceOrder) = serde_json::from_slice(payload).ok()?;
    if vault.format != FORMAT {
        return None;
    }
    let review = order.review(&vault.address).ok()?;
    let salt = decode::<16>(&vault.salt)?;
    let iv = decode::<12>(&vault.iv)?;
    let sealed = decode::<{ SEED_BYTES + 16 }>(&vault.data)?;
    let token = HEXLOWER.encode(
        &Sha3_256::new()
            .chain_update(b"OTH/v1/encrypted-handoff/04\0")
            .chain_update(payload)
            .finalize(),
    );
    if password.is_empty() {
        return Some(format!("{token}{review}").into_bytes());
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
    let tx = order
        .approve(&key_from_seed(&seed[..]).ok()?, &review)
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

    #[test]
    fn batch_review_shows_every_row_and_rejects_changed_destination_or_amount() {
        let (mut request, password) = fixture();
        let to = request[1]["action"]["to"].clone();
        let other = key_from_seed(&random_bytes::<SEED_BYTES>()[..])
            .unwrap()
            .address()
            .unwrap();
        request[1]["action"] = json!({"type":"multiTransfer","network":"a".repeat(64),
            "payments":[{"to":to,"amount":1},{"to":other,"amount":1_000_000}],"memo":"Batch"});
        let bytes = serde_json::to_vec(&request).unwrap();
        let review = execute(&[], &bytes).unwrap();
        let text = std::str::from_utf8(&review[TOKEN..]).unwrap();
        assert!(text.starts_with("1.000001 OTH TOTAL\n2 RECIPIENTS"));
        assert!(text.contains(&format!("01   0.000001 OTH\n{}", to.as_str().unwrap())));
        assert!(text.contains(&format!("02   1 OTH\n{other}")));
        let signed = execute(password.as_bytes(), &[&review[..TOKEN], &bytes].concat()).unwrap();
        let tx = &serde_json::from_slice::<serde_json::Value>(&signed).unwrap()["txs"][0];
        assert_eq!(tx["action"], request[1]["action"]);
        verify_transaction(tx).unwrap();
        for (path, value) in [
            ("/1/action/payments/0/amount", json!(2)),
            ("/1/action/network", json!("c".repeat(64))),
            ("/1/action/payments", json!([{"to":to,"amount":1}])),
        ] {
            let mut changed = request.clone();
            *changed.pointer_mut(path).unwrap() = value;
            let payload = serde_json::to_vec(&changed).unwrap();
            assert!(execute(&[], &payload).is_some());
            assert!(execute(password.as_bytes(), &[&review[..TOKEN], &payload].concat()).is_none());
        }
    }

    #[test]
    fn reference_orders_display_full_ids_and_bind_the_operation() {
        let (mut request, password) = fixture();
        let id = "F1".repeat(32);
        let mut labels = std::collections::HashSet::new();
        let mut tokens = std::collections::HashSet::new();
        let mut old_token = None;
        for op in [
            "claimEscrow",
            "refundEscrow",
            "claimStream",
            "refundMilestone",
            "cancelOrder",
            "revoke",
            "revokeSponsor",
            "shieldCancel",
            "shieldVeto",
            "shieldRetire",
            "revokeFile",
            "vote",
            "voteChange",
        ] {
            let mut action = json!({"type":op,"id":id,"network":"b".repeat(64)});
            if matches!(op, "vote" | "voteChange") {
                action["yes"] = json!(op == "vote");
            }
            request[1]["action"] = action;
            let bytes = serde_json::to_vec(&request).unwrap();
            let review = execute(&[], &bytes).unwrap();
            let (token, description) = review.split_at(TOKEN);
            let text = std::str::from_utf8(description).unwrap();
            assert!(text.contains(&format!("REFERENCE TRANSACTION\n{id}\n")));
            assert!(labels.insert(text.lines().next().unwrap().to_owned()));
            assert!(tokens.insert(token.to_vec()));
            if op == "vote" {
                assert!(text.starts_with("VOTE YES ON PROPOSAL\n"));
            } else if op == "voteChange" {
                assert!(text.starts_with("VOTE NO ON STAKE-WEIGHTED CHANGE\n"));
            }
            if let Some(previous) = old_token {
                let stale = [previous, bytes].concat();
                assert!(execute(password.as_bytes(), &stale).is_none());
            }
            old_token = Some(token.to_vec());
            request[1]["action"]["id"] = json!(id.to_ascii_lowercase());
            assert!(execute(&[], &serde_json::to_vec(&request).unwrap()).is_none());
        }
    }

    #[test]
    fn timed_and_contact_reviews_show_complete_authority_and_amounts() {
        let (mut request, _) = fixture();
        let to = request[1]["action"]["to"].clone();
        let address = to.as_str().unwrap();
        for (mut action, fields) in [
            (
                json!({"type":"shieldAdd","to":to}),
                vec!["ADD SHIELD CONTACT", address],
            ),
            (
                json!({"type":"shieldRemove","to":to}),
                vec!["REMOVE SHIELD CONTACT", address],
            ),
            (
                json!({"type":"shieldSend","amount":1,"to":to,"delayMs":30_000}),
                vec!["0.000001 OTH", "30000 MS", address],
            ),
            (
                json!({"type":"shieldSend","amount":123,"to":to,"delayMs":2_592_000_000u64}),
                vec!["0.000123 OTH", "2592000000 MS", address],
            ),
            (
                json!({"type":"createEscrow","to":to,"amount":1_000_001,"unlockAt":1_900_000_000_000u64,"expiresAt":1_931_535_999_999u64}),
                vec![
                    "1.000001 OTH",
                    "1900000000000 UNIX MS",
                    "1931535999999 UNIX MS",
                    address,
                ],
            ),
            (
                json!({"type":"lockToken","amount":250,"symbol":"O2","unlockAt":1_900_000_000_000u64}),
                vec!["O2", "250 ATOMIC UNITS", "1900000000000 UNIX MS"],
            ),
        ] {
            action["network"] = json!("c".repeat(64));
            request[1]["action"] = action;
            let review = execute(&[], &serde_json::to_vec(&request).unwrap()).unwrap();
            let text = std::str::from_utf8(&review[TOKEN..]).unwrap();
            for field in fields {
                assert!(text.contains(field));
            }
            request[1]["action"]["unexpected"] = json!(1);
            assert!(execute(&[], &serde_json::to_vec(&request).unwrap()).is_none());
        }
    }

    #[test]
    fn malformed_and_ambiguous_device_orders_fail_before_unlock() {
        let (mut request, _) = fixture();
        let to = request[1]["action"]["to"].clone();
        let from = request[1]["from"].clone();
        let extra = key_from_seed(&random_bytes::<SEED_BYTES>()[..])
            .unwrap()
            .address()
            .unwrap();
        let id = "F".repeat(64);
        for mut action in [
            json!({"type":"multiTransfer","payments":[]}),
            json!({"type":"multiTransfer","payments":[[to,1]]}),
            json!({"type":"multiTransfer","payments":[{"to":from,"amount":1}]}),
            json!({"type":"multiTransfer","payments":[{"to":to,"amount":0}]}),
            json!({"type":"multiTransfer","payments":[{"to":to,"amount":1,"memo":"hidden"}]}),
            json!({"type":"multiTransfer","payments":[{"to":to,"amount":1},{"to":to,"amount":2}]}),
            json!({"type":"multiTransfer","payments":[{"to":to,"amount":1},{"to":extra,"amount":orethium_local::SUPPLY}]}),
            json!({"type":"stake","amount":1,"validator":0}),
            json!({"type":"unstake","amount":0,"validator":2}),
            json!({"type":"stake","amount":10,"validator":8}),
            json!({"type":"claimRewards","to":to}),
            json!({"type":"sendToken","symbol":"OTH","to":to,"amount":1}),
            json!({"type":"sendToken","symbol":"TO\nKEN","to":to,"amount":1}),
            json!({"type":"revokeToken","symbol":"OO","spender":from,"expected":1}),
            json!({"type":"unlockToken","symbol":"OO","id":"1"}),
            json!({"type":"transferNft","id":id,"to":from}),
            json!({"type":"cancelPayment","id":"a".repeat(64)}),
            json!({"type":"cancelRotation","newKey":to}),
            json!({"type":"cancelRecovery","owner":from}),
            json!({"type":"shieldAdd","to":from}),
            json!({"type":"shieldRemove","to":"OTH"}),
            json!({"type":"shieldSend","to":to,"amount":1,"delayMs":29_999}),
            json!({"type":"shieldSend","to":to,"amount":1,"delayMs":2_592_000_001u64}),
            json!({"type":"shieldSend","to":to,"amount":0,"delayMs":30_000}),
            json!({"type":"vote","id":id}),
            json!({"type":"voteChange","id":id,"yes":"false"}),
            json!({"type":"vote","id":id,"yes":1}),
            json!({"type":"claimEscrow","id":id,"amount":1}),
            json!({"type":"createEscrow","to":to,"amount":1,"unlockAt":1,"expiresAt":1}),
            json!({"type":"createEscrow","to":to,"amount":1,"unlockAt":2,"expiresAt":1}),
            json!({"type":"createEscrow","to":to,"amount":1,"unlockAt":1,"expiresAt":31_536_000_001u64}),
            json!({"type":"createEscrow","to":to,"amount":1,"unlockAt":9_007_199_254_740_991u64,"expiresAt":9_007_199_254_740_992u64}),
            json!({"type":"lockToken","amount":1,"symbol":"OTH","unlockAt":5}),
            json!({"type":"lockToken","amount":1,"symbol":"O2","unlockAt":0}),
            json!({"type":"lockToken","amount":1,"symbol":"O2","unlockAt":9_007_199_254_740_992u64}),
            json!({"type":"approveToken","spender":to,"amount":9}),
        ] {
            action["network"] = json!("a".repeat(64));
            request[1]["action"] = action;
            assert!(execute(&[], &serde_json::to_vec(&request).unwrap()).is_none());
        }
        request[1]["action"] = json!({"type":"multiTransfer","network":"a".repeat(64),
            "payments":[{"to":to,"amount":1}]});
        let encoded = serde_json::to_string(&request).unwrap();
        for field in ["amount", "type", "network", "nonce", "format"] {
            let duplicate = encoded.replacen(
                &format!("\"{field}\":"),
                &format!("\"{field}\":1,\"{field}\":"),
                1,
            );
            assert_ne!(duplicate, encoded);
            assert!(execute(&[], duplicate.as_bytes()).is_none());
        }
    }
}
