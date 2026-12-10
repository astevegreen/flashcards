//! In-app updates for the direct-download Windows build (tauri-plugin-updater, GitHub Releases).
//!
//! The committed `tauri.conf.json` has no `plugins.updater` section: the release workflow merges
//! one in (`scripts/desktop-release-config.mjs`) with the public key from the
//! `TAURI_UPDATER_PUBKEY` repository variable. A build without it (dev, CI, the Microsoft Store
//! build, which the Store updates itself) never registers the plugin, so it never checks.

/// The updater is configured: `plugins.updater` has a non-empty `pubkey` and at least one endpoint.
pub fn configured(updater: Option<&serde_json::Value>) -> bool {
    let Some(updater) = updater else {
        return false;
    };
    let pubkey = updater.get("pubkey").and_then(|v| v.as_str()).unwrap_or("");
    let has_endpoint = updater
        .get("endpoints")
        .and_then(|v| v.as_array())
        .is_some_and(|list| list.iter().any(|e| e.as_str().is_some_and(|s| !s.trim().is_empty())));
    !pubkey.trim().is_empty() && has_endpoint
}

/// Whether this build checks for updates; the web app asks once after boot.
#[tauri::command]
pub fn updater_enabled<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> bool {
    configured(app.config().plugins.0.get("updater"))
}

#[cfg(test)]
mod tests {
    use super::configured;
    use serde_json::json;

    #[test]
    fn needs_a_pubkey_and_an_endpoint() {
        let url = "https://github.com/o/r/releases/latest/download/latest.json";
        assert!(configured(Some(&json!({ "pubkey": "abc", "endpoints": [url] }))));
        assert!(!configured(None));
        assert!(!configured(Some(&json!(null))));
        assert!(!configured(Some(&json!({ "pubkey": "", "endpoints": [url] }))));
        assert!(!configured(Some(&json!({ "pubkey": "  ", "endpoints": [url] }))));
        assert!(!configured(Some(&json!({ "pubkey": "abc", "endpoints": [] }))));
        assert!(!configured(Some(&json!({ "pubkey": "abc", "endpoints": [""] }))));
        assert!(!configured(Some(&json!({ "pubkey": "abc" }))));
    }
}
