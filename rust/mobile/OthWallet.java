package dev.orethium.wallet;

import java.util.Arrays;

/** Load only from the app's own installed native libraries. Retain this JNI name in R8. */
public final class OthWallet {
    private OthWallet() {}

    private static native byte[] executeNative(byte[] secret, byte[] request);

    private static native byte[] handoffNative(byte[] password, byte[] input);

    /** Empty password reviews the order. A password requires a prior 64-byte review token. */
    public static byte[] handoff(byte[] password, byte[] input) {
        if (password == null) throw new IllegalArgumentException("Missing password buffer");
        try {
            int prefix = password.length == 0 ? 0 : 64;
            if (password.length > 1024 || input == null || input == password ||
                input.length <= prefix || input.length > 4096 + prefix)
                throw new IllegalArgumentException("Invalid handoff buffers");
            byte[] result = Loader.handoff(password, input);
            if (result == null || result.length <= 64 || result.length > 65536)
                throw new IllegalArgumentException("Transfer approval rejected");
            return result;
        } finally {
            Arrays.fill(password, (byte)0);
        }
    }

    private static final class Loader {
        static {
            System.loadLibrary("oth_wallet");
        }
        static byte[] handoff(byte[] password, byte[] input) {
            return handoffNative(password, input);
        }
        static byte[] call(byte[] secret, byte[] request) {
            return executeNative(secret, request);
        }
    }

    /** Consumes a writable disposable secret. Pass a zero-length array for review. */
    public static byte[] execute(byte[] secret, byte[] request) {
        if (secret == null) throw new IllegalArgumentException("Missing secret buffer");
        try {
            int size = secret.length;
            if ((size != 0 && size != 104 && size != 211) || request == null ||
                    request == secret || request.length == 0 || request.length > 4096) {
                throw new IllegalArgumentException("Invalid wallet buffers");
            }
            byte[] result = Loader.call(secret, request);
            if (result == null || result.length == 0 || result.length > 65536) {
                throw new IllegalArgumentException("Wallet request rejected");
            }
            return result;
        } finally {
            Arrays.fill(secret, (byte) 0);
        }
    }
}
