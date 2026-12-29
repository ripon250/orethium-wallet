import OthWalletCore

public enum OthWallet {
    public enum Failure: Error { case rejected }

    /// An empty password reviews the order. Approval requires the original 64-byte token.
    public static func handoff(password: inout [UInt8], input: [UInt8]) throws -> [UInt8] {
        defer {
            for i in password.indices { password[i] = 0 }
        }
        let prefix = password.isEmpty ? 0 : 64
        guard password.count <= 1024, input.count > prefix, input.count <= 8192 + prefix else {
            throw Failure.rejected
        }
        var result = [UInt8](repeating: 0, count: 65_536)
        let count = password.withUnsafeMutableBufferPointer { pass in
            input.withUnsafeBufferPointer { data in
                result.withUnsafeMutableBufferPointer { output in
                    oth_handoff_v1(pass.baseAddress, pass.count, data.baseAddress, data.count,
                                   output.baseAddress, output.count)
                }
            }
        }
        guard (65...result.count).contains(count) else { throw Failure.rejected }
        return Array(result.prefix(count))
    }

    /// Supply a unique disposable buffer, or an empty buffer for public review.
    /// Never convert private bytes to String or copy them to another container.
    public static func execute(secret: inout [UInt8], request: [UInt8]) throws -> [UInt8] {
        defer {
            for i in secret.indices {
                secret[i] = 0
            }
        }
        guard [0, 104, 211].contains(secret.count), (1...4096).contains(request.count) else {
            throw Failure.rejected
        }
        var result = [UInt8](repeating: 0, count: 65_536)
        let count = secret.withUnsafeMutableBufferPointer { key in
            request.withUnsafeBufferPointer { input in
                result.withUnsafeMutableBufferPointer { output in
                    oth_wallet_v1(key.baseAddress, key.count, input.baseAddress, input.count,
                                  output.baseAddress, output.count)
                }
            }
        }
        guard (1...result.count).contains(count) else {
            throw Failure.rejected
        }
        return Array(result.prefix(count))
    }
}
