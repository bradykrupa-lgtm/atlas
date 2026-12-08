// Atlas's bridge to Apple Intelligence (the on-device model in macOS 26).
// Atlas compiles this on your Mac the first time it runs:
//   xcrun swiftc -O -parse-as-library -target arm64-apple-macos26.0 AtlasAppleAI.swift -o atlas-apple-ai
//
//   atlas-apple-ai --check        -> {"available":true} or {"available":false,"reason":"..."}
//   echo '{"instructions":"...","prompt":"...","maxTokens":800}' | atlas-apple-ai
//                                 -> {"ok":true,"text":"..."} or {"ok":false,"error":"..."}
// Everything runs on the Mac; nothing is sent anywhere.

import Foundation
import FoundationModels

struct Request: Decodable {
    let instructions: String
    let prompt: String
    let maxTokens: Int?
    let temperature: Double?
}

func emit(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object) {
        FileHandle.standardOutput.write(data)
    }
}

@main
struct AtlasAppleAI {
    static func main() async {
        let model = SystemLanguageModel.default

        if CommandLine.arguments.contains("--check") {
            switch model.availability {
            case .available:
                emit(["available": true])
            case .unavailable(let reason):
                emit(["available": false, "reason": String(describing: reason)])
            }
            return
        }

        let input = FileHandle.standardInput.readDataToEndOfFile()
        guard let request = try? JSONDecoder().decode(Request.self, from: input) else {
            emit(["ok": false, "error": "bad-input"])
            exit(1)
        }

        if case .unavailable(let reason) = model.availability {
            emit(["ok": false, "error": "unavailable", "reason": String(describing: reason)])
            exit(2)
        }

        let session = LanguageModelSession(instructions: request.instructions)
        let options = GenerationOptions(
            temperature: request.temperature ?? 0.5,
            maximumResponseTokens: request.maxTokens ?? 800
        )
        do {
            let response = try await session.respond(to: request.prompt, options: options)
            emit(["ok": true, "text": response.content])
        } catch let error as LanguageModelSession.GenerationError {
            switch error {
            case .exceededContextWindowSize:
                emit(["ok": false, "error": "context"])
            case .guardrailViolation:
                emit(["ok": false, "error": "guardrail"])
            default:
                emit(["ok": false, "error": String(describing: error)])
            }
            exit(3)
        } catch {
            emit(["ok": false, "error": String(describing: error)])
            exit(3)
        }
    }
}
