import Capacitor
import UIKit
#if !targetEnvironment(macCatalyst)
import DeclaredAgeRange
import PermissionKit
#endif

/// Apple's age range for the person using this iPhone or iPad (Declared Age
/// Range), and its question to a parent about a big change to the app
/// (PermissionKit). Never a birthdate: only a range like 16 to 17.
///
/// The website decides when to ask and what to do with the answer; nothing
/// here opens a sheet on its own. It should call `requirements` first and ask
/// only when Apple says so. Older systems and the Mac answer
/// `supported: false`, and everything carries on as before.
@objc(AgeRangePlugin)
public class AgeRangePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AgeRangePlugin"
    public let jsName = "AgeRange"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requirements", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestRange", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "askParent", returnType: CAPPluginReturnPromise)
    ]

    private var answers: Task<Void, Never>?

    deinit {
        answers?.cancel()
    }

    override public func load() {
        #if !targetEnvironment(macCatalyst)
        guard #available(iOS 26.2, *) else { return }
        // A parent can answer hours later, before the page is listening, so
        // each answer is held until it does.
        answers = Task { [weak self] in
            for await response in AskCenter.shared.responses(for: SignificantAppUpdateTopic.self) {
                self?.notifyListeners(
                    "parentAnswer",
                    data: ["id": response.question.id.uuidString, "approved": response.choice.answer == .approval],
                    retainUntilConsumed: true
                )
            }
        }
        #endif
    }

    /// What Apple says applies to this person. Shows nothing.
    @objc func requirements(_ call: CAPPluginCall) {
        #if !targetEnvironment(macCatalyst)
        if #available(iOS 26.2, *) {
            Task {
                do {
                    call.resolve(try await Self.currentRequirements())
                } catch {
                    call.reject("Couldn't check with Apple.", "unavailable", error)
                }
            }
            return
        }
        #endif
        call.resolve(["supported": false, "ageRange": false, "parentConsent": false])
    }

    /// Asks for the age range. Apple may show its own sheet, and may use its
    /// own ages instead of these. `shared: false` means the person declined.
    /// A missing `lower` means younger than the lowest age, and a missing
    /// `upper` means the highest age or older.
    @objc func requestRange(_ call: CAPPluginCall) {
        #if !targetEnvironment(macCatalyst)
        if #available(iOS 26.2, *) {
            Task { @MainActor [weak self] in
                guard let viewController = self?.bridge?.viewController else {
                    call.reject("Campus OS isn't on screen.", "unavailable")
                    return
                }
                do {
                    let response = try await AgeRangeService.shared.requestAgeRange(ageGates: 13, 16, 18, in: viewController)
                    switch response {
                    case .sharing(let range):
                        var result: [String: Any] = ["shared": true]
                        if let lower = range.lowerBound { result["lower"] = lower }
                        if let upper = range.upperBound { result["upper"] = upper }
                        call.resolve(result)
                    case .declinedSharing:
                        call.resolve(["shared": false])
                    @unknown default:
                        call.reject("Apple gave an answer this version doesn't know.", "unavailable")
                    }
                } catch {
                    call.reject("Couldn't get an age range from Apple.", "unavailable", error)
                }
            }
            return
        }
        #endif
        call.reject("This needs iOS 26.2 or later.", "unsupported")
    }

    /// Opens Apple's sheet for sending a parent a question about a change,
    /// described in `description`. Resolves with the question's id, not the
    /// answer: that comes later as a "parentAnswer" event with the same id.
    @objc func askParent(_ call: CAPPluginCall) {
        guard let description = call.getString("description"), !description.isEmpty else {
            call.reject("A description of the change is required.", "invalid")
            return
        }
        #if !targetEnvironment(macCatalyst)
        if #available(iOS 26.2, *) {
            Task { @MainActor [weak self] in
                guard let viewController = self?.bridge?.viewController else {
                    call.reject("Campus OS isn't on screen.", "unavailable")
                    return
                }
                let question = PermissionQuestion(significantAppUpdateTopic: SignificantAppUpdateTopic(description: description))
                do {
                    try await AskCenter.shared.ask(question, in: viewController)
                    call.resolve(["id": question.id.uuidString])
                } catch {
                    call.reject("Couldn't send the question to a parent.", "unavailable", error)
                }
            }
            return
        }
        #endif
        call.reject("This needs iOS 26.2 or later.", "unsupported")
    }

    #if !targetEnvironment(macCatalyst)
    /// iOS 26.4 says separately whether the age range and a parent's consent
    /// are needed. Before that there's one yes or no for both, and the
    /// website still has to check that the person is under 18.
    @available(iOS 26.2, *)
    private static func currentRequirements() async throws -> [String: Any] {
        if #available(iOS 26.4, *) {
            let required = try await AgeRangeService.shared.requiredRegulatoryFeatures
            return [
                "supported": true,
                "ageRange": required.contains(.declaredAgeRangeRequired),
                "parentConsent": required.contains(.significantAppChangeRequiresParentalConsent)
            ]
        }
        let applies = try await AgeRangeService.shared.isEligibleForAgeFeatures
        return ["supported": true, "ageRange": applies, "parentConsent": applies]
    }
    #endif
}
