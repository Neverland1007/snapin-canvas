import Foundation
import Security

// Use stdin for both new and replacement keys. Never put secrets in argv.
let action = CommandLine.arguments[1]
let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "Snapin Canvas · OpenAI Images",
    kSecAttrAccount as String: CommandLine.arguments[2]
]
var status: OSStatus = errSecParam
switch action {
case "get":
    var value: CFTypeRef?
    var read = query
    read[kSecReturnData as String] = true
    status = SecItemCopyMatching(read as CFDictionary, &value)
    if status == errSecSuccess, let data = value as? Data {
        FileHandle.standardOutput.write(data)
    }
case "save":
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard !data.isEmpty else { exit(2) }
    let update = [kSecValueData as String: data]
    status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
    if status == errSecItemNotFound {
        status = SecItemAdd(query.merging(update) { _, new in new } as CFDictionary, nil)
    }
case "remove":
    status = SecItemDelete(query as CFDictionary)
default: exit(2)
}
if status != errSecSuccess && status != errSecItemNotFound { exit(1) }
