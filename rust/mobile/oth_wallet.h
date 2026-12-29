#ifndef OTH_WALLET_H
#define OTH_WALLET_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Provide distinct, valid buffers. Secret is writable and single-use.
 * Pass NULL with a zero secret length only for public review. The caller
 * must wipe any private inputs even if an invalid request is rejected.
 * Input must be 1..4096 bytes. Provide exactly 65536 bytes of output space.
 * Returns zero on failure or the length of the UTF-8 reply without a NUL. */
size_t oth_wallet_v1(uint8_t *secret, size_t secret_len,
                     const uint8_t *input, size_t input_len,
                     uint8_t *output, size_t output_len);

/* Encrypted backup + OTH-REQUEST-1. Empty password means review.
 * Input is a JSON pair [backup, order] up to 8192 bytes. Present the reply
 * after its first 64 bytes, then prefix the same input with those 64 bytes
 * for approval with 1..1024 password bytes. Same buffer rules as above. */
size_t oth_handoff_v1(uint8_t *password, size_t password_len,
                      const uint8_t *input, size_t input_len,
                      uint8_t *output, size_t output_len);

#ifdef __cplusplus
}
#endif

#endif
