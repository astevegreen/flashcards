// swift-tools-version: 5.9
import PackageDescription

// DO NOT MODIFY THIS FILE - managed by Capacitor CLI commands
let package = Package(
    name: "CapApp-SPM",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "CapApp-SPM",
            targets: ["CapApp-SPM"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "symlinks/capacitor-ios"),
        .package(name: "CapacitorCommunitySqlite", path: "../../../../../node_modules/.pnpm/@capacitor-community+sqlite@9.0.0_@capacitor+core@9.2.0/node_modules/@capacitor-community/sqlite"),
        .package(name: "CapacitorMlkitDigitalInkRecognition", path: "../../../../../node_modules/.pnpm/@capacitor-mlkit+digital-in_d31a6611ec48842ede87e70329ec5f16/node_modules/@capacitor-mlkit/digital-ink-recognition"),
        .package(name: "CapacitorApp", path: "../../../../../node_modules/.pnpm/@capacitor+app@9.0.2_@capacitor+core@9.2.0/node_modules/@capacitor/app"),
        .package(name: "CapacitorBrowser", path: "../../../../../node_modules/.pnpm/@capacitor+browser@9.0.2_@capacitor+core@9.2.0/node_modules/@capacitor/browser"),
        .package(name: "CapacitorFilesystem", path: "../../../../../node_modules/.pnpm/@capacitor+filesystem@9.0.0_@capacitor+core@9.2.0/node_modules/@capacitor/filesystem"),
        .package(name: "CapacitorHaptics", path: "../../../../../node_modules/.pnpm/@capacitor+haptics@9.0.0_@capacitor+core@9.2.0/node_modules/@capacitor/haptics"),
        .package(name: "CapacitorLocalNotifications", path: "../../../../../node_modules/.pnpm/@capacitor+local-notifications@9.0.1_@capacitor+core@9.2.0/node_modules/@capacitor/local-notifications"),
        .package(name: "CapacitorShare", path: "../../../../../node_modules/.pnpm/@capacitor+share@9.0.2_@capacitor+core@9.2.0/node_modules/@capacitor/share"),
        .package(name: "CapawesomeCapacitorFilePicker", path: "../../../../../node_modules/.pnpm/@capawesome+capacitor-file-_9c3052f9bef4552cf3df318096e8ae74/node_modules/@capawesome/capacitor-file-picker"),
        .package(name: "CapgoCapacitorSocialLogin", path: "../../../../../node_modules/.pnpm/@capgo+capacitor-social-login@9.0.3_@capacitor+core@9.2.0/node_modules/@capgo/capacitor-social-login"),
        .package(name: "CapgoNativePurchases", path: "../../../../../node_modules/.pnpm/@capgo+native-purchases@9.0.1_@capacitor+core@9.2.0/node_modules/@capgo/native-purchases"),
        .package(name: "FlashCapacitorSecureStorage", path: "../../../../../packages/capacitor-secure-storage")
    ],
    targets: [
        .target(
            name: "CapApp-SPM",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "CapacitorCommunitySqlite", package: "CapacitorCommunitySqlite"),
                .product(name: "CapacitorMlkitDigitalInkRecognition", package: "CapacitorMlkitDigitalInkRecognition"),
                .product(name: "CapacitorApp", package: "CapacitorApp"),
                .product(name: "CapacitorBrowser", package: "CapacitorBrowser"),
                .product(name: "CapacitorFilesystem", package: "CapacitorFilesystem"),
                .product(name: "CapacitorHaptics", package: "CapacitorHaptics"),
                .product(name: "CapacitorLocalNotifications", package: "CapacitorLocalNotifications"),
                .product(name: "CapacitorShare", package: "CapacitorShare"),
                .product(name: "CapawesomeCapacitorFilePicker", package: "CapawesomeCapacitorFilePicker"),
                .product(name: "CapgoCapacitorSocialLogin", package: "CapgoCapacitorSocialLogin"),
                .product(name: "CapgoNativePurchases", package: "CapgoNativePurchases"),
                .product(name: "FlashCapacitorSecureStorage", package: "FlashCapacitorSecureStorage")
            ]
        )
    ]
)
