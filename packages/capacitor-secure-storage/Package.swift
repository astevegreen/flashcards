// swift-tools-version: 5.9
import PackageDescription

// The package and product name must match what `cap sync` derives from the npm name
// `@flash/capacitor-secure-storage` ("FlashCapacitorSecureStorage").
let package = Package(
    name: "FlashCapacitorSecureStorage",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "FlashCapacitorSecureStorage",
            targets: ["FlashSecureStoragePlugin"])
    ],
    dependencies: [
        // Written by `cap sync ios` (Capacitor 9): every plugin points at the app's Capacitor source
        // package (node_modules/@capacitor/ios, through the CapApp-SPM symlink), so SPM sees one
        // Capacitor. Committed in the synced form so a sync leaves this file unchanged.
        .package(name: "capacitor-ios", path: "../../apps/mobile/ios/App/CapApp-SPM/symlinks/capacitor-ios")
    ],
    targets: [
        .target(
            name: "FlashSecureStoragePlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios")
            ],
            path: "ios/Sources/FlashSecureStoragePlugin",
            resources: [.process("PrivacyInfo.xcprivacy")])
    ]
)
