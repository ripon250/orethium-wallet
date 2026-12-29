using System;
using System.Security.Cryptography;
using System.Text;
using Orethium;

// Exercise the actual C ABI with disposable keys. Only public transaction bytes leave this process.
public static class BindingCheck
{
    private static string Call(byte[] key, string request)
    {
        try
        {
            return Encoding.UTF8.GetString(OthWallet.Execute(key, Encoding.UTF8.GetBytes(request)));
        }
        finally
        {
            if (Array.Exists(key, value => value != 0))
                throw new InvalidOperationException("Secret buffer retained");
        }
    }

    private static string Field(string text, string name)
    {
        string label = "\"" + name + "\":\"";
        int pos = text.IndexOf(label, StringComparison.Ordinal);
        if (pos < 0) throw new InvalidOperationException("Missing public field");
        int start = pos + label.Length;
        return text.Substring(start, text.IndexOf('"', start) - start);
    }

    private static void Handoff(string expected)
    {
        using (var input = new System.IO.BinaryReader(Console.OpenStandardInput()))
        {
            byte[] pass = input.ReadBytes(32);
            try
            {
                int count = (input.ReadByte() << 8) | input.ReadByte();
                if (count > 8192) throw new InvalidOperationException("Oversized transfer");
                byte[] data = input.ReadBytes(count);
                byte[] review = OthWallet.Handoff(new byte[0], data);
                if (expected.Length == 0 || !Encoding.UTF8.GetString(review, 64, review.Length-64).StartsWith(expected, StringComparison.Ordinal))
                    throw new InvalidOperationException("Invalid review");
                byte[] pay = new byte[64 + data.Length];
                Buffer.BlockCopy(review, 0, pay, 0, 64);
                Buffer.BlockCopy(data, 0, pay, 64, data.Length);
                pay[0] ^= 1;
                try
                {
                    OthWallet.Handoff((byte[])pass.Clone(), pay);
                    throw new InvalidOperationException("Mismatched review allowed");
                }
                catch (ArgumentException) { pay[0] ^= 1; }
                byte[] signed = OthWallet.Handoff(pass, pay);
                if (Array.Exists(pass, b => b != 0)) throw new InvalidOperationException("Password retained");
                Console.OpenStandardOutput().Write(signed, 0, signed.Length);
            }
            finally { Array.Clear(pass, 0, pass.Length); }
        }
    }

    public static void Main(string[] args)
    {
        if (args.Length == 2 && args[0] == "--handoff") { Handoff(args[1]); return; }
        byte[] seed = new byte[104];
        byte[] other = new byte[104];
        try
        {
            using (RandomNumberGenerator rng = RandomNumberGenerator.Create())
            {
                rng.GetBytes(seed);
                rng.GetBytes(other);
            }
            string account = "{\"op\":\"address\"}";
            string from = Field(Call((byte[])seed.Clone(), account), "address");
            string to = Field(Call(other, account), "address");
            string order = "{\"network\":\"" + new string('1', 64) + "\",\"from\":\"" + from +
                "\",\"to\":\"" + to + "\",\"amount\":1100001,\"confirmedSequence\":2," +
                "\"available\":2000000,\"limit\":1200000,\"memo\":\"Local test\"}";
            string review = Call(new byte[0], "{\"op\":\"review\",\"payment\":" + order + "}");
            if (Field(review, "displayOTH") != "1.100001") throw new InvalidOperationException("Wrong amount");
            string approved = "{\"op\":\"sign\",\"reviewId\":\"" + Field(review, "reviewId") +
                "\",\"payment\":" + order + "}";
            try
            {
                Call((byte[])seed.Clone(), approved.Replace("1100001", "1100002"));
                throw new InvalidOperationException("Approval allowed edits");
            }
            catch (ArgumentException)
            {
                // Only the exact reviewed order is eligible.
            }
            Console.WriteLine(Call(seed, approved));
        }
        finally
        {
            Array.Clear(seed, 0, seed.Length);
            Array.Clear(other, 0, other.Length);
        }
    }
}
