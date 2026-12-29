using System;
using System.Runtime.InteropServices;

namespace Orethium
{
    /// <summary>Offline Suite 04 transfer requests. Load from a trusted app installation.</summary>
    public static class OthWallet
    {
        [DefaultDllImportSearchPaths(DllImportSearchPath.ApplicationDirectory | DllImportSearchPath.System32)]
        [DllImport("oth_wallet", ExactSpelling = true, CallingConvention = CallingConvention.Cdecl)]
        private static extern UIntPtr oth_wallet_v1(
            [In, Out] byte[] secret, UIntPtr secretLen,
            [In] byte[] input, UIntPtr inputLen,
            [Out] byte[] output, UIntPtr outputLen);

        [DefaultDllImportSearchPaths(DllImportSearchPath.ApplicationDirectory | DllImportSearchPath.System32)]
        [DllImport("oth_wallet", ExactSpelling = true, CallingConvention = CallingConvention.Cdecl)]
        private static extern UIntPtr oth_handoff_v1(
            [In, Out] byte[] password, UIntPtr passwordLen,
            [In] byte[] input, UIntPtr inputLen,
            [Out] byte[] output, UIntPtr outputLen);

        /// <summary>Empty password reviews the order. A password requires a prior 64-byte review token.</summary>
        public static byte[] Handoff(byte[] password, byte[] input)
        {
            if (password == null) throw new ArgumentNullException("password");
            try
            {
                int prefix = password.Length == 0 ? 0 : 64;
                if (password.Length > 1024 || input == null || input == password ||
                    input.Length <= prefix || input.Length > 8192 + prefix)
                    throw new ArgumentException("Invalid handoff buffers");
                byte[] result = new byte[65536];
                ulong count = oth_handoff_v1(password, (UIntPtr)(uint)password.Length,
                    input, (UIntPtr)(uint)input.Length, result, (UIntPtr)(uint)result.Length).ToUInt64();
                if (count <= 64 || count > (ulong)result.Length)
                    throw new ArgumentException("Transfer approval rejected");
                Array.Resize(ref result, (int)count);
                return result;
            }
            finally
            {
                Array.Clear(password, 0, password.Length);
            }
        }

        /// <summary>Consumes a writable disposable secret. Use an empty array for review.</summary>
        public static byte[] Execute(byte[] secret, byte[] request)
        {
            if (secret == null) throw new ArgumentNullException("secret");
            try
            {
                if ((secret.Length != 0 && secret.Length != 104 && secret.Length != 211) ||
                    request == null || request == secret || request.Length == 0 || request.Length > 4096)
                    throw new ArgumentException("Invalid wallet buffers");
                byte[] result = new byte[65536];
                ulong count = oth_wallet_v1(secret, (UIntPtr)(uint)secret.Length,
                    request, (UIntPtr)(uint)request.Length, result, (UIntPtr)(uint)result.Length).ToUInt64();
                if (count == 0 || count > (ulong)result.Length)
                    throw new ArgumentException("Wallet request rejected");
                Array.Resize(ref result, (int)count);
                return result;
            }
            finally
            {
                Array.Clear(secret, 0, secret.Length);
            }
        }
    }
}
