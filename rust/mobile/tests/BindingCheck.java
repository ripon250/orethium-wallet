package dev.orethium.wallet;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Arrays;

/** JVM-only integration check. Outputs one public, disposable signed transaction. */
public final class BindingCheck {
    private static String call(byte[] unlock, String request) {
        try {
            return new String(OthWallet.execute(unlock, request.getBytes(StandardCharsets.UTF_8)),
                              StandardCharsets.UTF_8);
        } finally {
            for (byte value : unlock) {
                if (value != 0) throw new AssertionError("Secret buffer retained");
            }
        }
    }

    private static String field(String json, String name) {
        String key = "\"" + name + "\":\"";
        int position = json.indexOf(key);
        if (position == -1) throw new AssertionError("Missing public field");
        int start = position + key.length();
        return json.substring(start, json.indexOf('"', start));
    }

    private static void handoff(String expectedPrefix) throws java.io.IOException {
        java.io.DataInputStream input = new java.io.DataInputStream(System.in);
        byte[] pass = new byte[32];
        try {
            input.readFully(pass);
            byte[] data = new byte[input.readUnsignedShort()];
            if (data.length > 8192) throw new AssertionError("Oversized request");
            input.readFully(data);
            byte[] review = OthWallet.handoff(new byte[0], data);
            if (expectedPrefix.isEmpty() || !new String(review, 64, review.length - 64, StandardCharsets.UTF_8).startsWith(expectedPrefix))
                throw new AssertionError("Invalid review");
            byte[] payload = Arrays.copyOf(review, 64 + data.length);
            System.arraycopy(data, 0, payload, 64, data.length);
            payload[2] ^= 1;
            try {
                OthWallet.handoff(pass.clone(), payload);
                throw new AssertionError("Mismatched review allowed");
            } catch (IllegalArgumentException expected) {
                payload[2] ^= 1;
            }
            byte[] result = OthWallet.handoff(pass, payload);
            for (byte b : pass) if (b != 0) throw new AssertionError("Password retained");
            System.out.write(result);
            System.out.flush();
        } finally { Arrays.fill(pass, (byte) 0); }
    }

    public static void main(String[] args) throws java.io.IOException {
        if (args.length == 2 && args[0].equals("--handoff")) { handoff(args[1]); return; }
        SecureRandom random = new SecureRandom();
        byte[] seed = new byte[104];
        random.nextBytes(seed);
        try {
            byte[] other = new byte[104];
            random.nextBytes(other);
            String account = "{\"op\":\"address\"}";
            String from = field(call(seed.clone(), account), "address");
            String to = field(call(other, account), "address");
            String order = "{\"network\":\"" + "1".repeat(64) + "\",\"from\":\"" + from +
                "\",\"to\":\"" + to + "\",\"amount\":1100001,\"confirmedSequence\":2," +
                "\"available\":2000000,\"limit\":1200000,\"memo\":\"Local test\"}";
            String review = call(new byte[0], "{\"op\":\"review\",\"payment\":" + order + "}");
            if (!field(review, "displayOTH").equals("1.100001")) throw new AssertionError("Display mismatch");
            String approved = "{\"op\":\"sign\",\"reviewId\":\"" + field(review, "reviewId") +
                "\",\"payment\":" + order + "}";
            try {
                call(seed.clone(), approved.replace("1100001", "1100002"));
                throw new AssertionError("Approval allowed edits");
            } catch (IllegalArgumentException expected) {
                // Only the exact reviewed order is eligible.
            }
            System.out.println(call(seed, approved));
        } finally {
            Arrays.fill(seed, (byte) 0);
        }
    }
}
