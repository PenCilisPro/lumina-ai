//! Tokens (GitHub, Google) kept on this computer only, in the OS keychain
//! (Windows Credential Manager, macOS Keychain, Secret Service on Linux).
//! They are never sent to the UI, the Lumina backend or the model.
//!
//! Electron's `safeStorage` blobs can't be read outside Chromium, so tokens
//! saved by the Electron build are not migrated: people sign in again.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

const SERVICE: &str = "ai.lumina.desktop";

/// What the UI may write (`desktop:secretSet`). Anything else is refused.
pub const UI_WRITABLE: [&str; 3] = ["github_token", "google_client_id", "google_client_secret"];

pub trait Store: Send + Sync {
    fn get(&self, key: &str) -> Option<String>;
    fn set(&self, key: &str, value: Option<&str>);
}

#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, String>>);
impl Store for MemoryStore {
    fn get(&self, key: &str) -> Option<String> {
        self.0.lock().unwrap().get(key).cloned()
    }
    fn set(&self, key: &str, value: Option<&str>) {
        let mut m = self.0.lock().unwrap();
        match value {
            Some(v) => m.insert(key.into(), v.into()),
            None => m.remove(key),
        };
    }
}

/// OS keychain, falling back to a `0600` file when no keychain is running
/// (a bare Linux box). The fallback is plain text, like Electron's own
/// fallback there; it only ever applies where there is no keychain.
pub struct KeyringStore {
    fallback: PathBuf,
    file: Mutex<HashMap<String, String>>,
}

impl KeyringStore {
    pub fn new(data_dir: PathBuf) -> KeyringStore {
        let fallback = data_dir.join("secrets.json");
        let file = std::fs::read_to_string(&fallback)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        KeyringStore { fallback, file: Mutex::new(file) }
    }
    fn persist(&self, m: &HashMap<String, String>) {
        if let Some(d) = self.fallback.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        if m.is_empty() {
            let _ = std::fs::remove_file(&self.fallback);
            return;
        }
        let _ = std::fs::write(&self.fallback, serde_json::to_string(m).unwrap_or_default());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.fallback, std::fs::Permissions::from_mode(0o600));
        }
    }
}

impl Store for KeyringStore {
    fn get(&self, key: &str) -> Option<String> {
        if let Ok(e) = keyring::Entry::new(SERVICE, key) {
            if let Ok(v) = e.get_password() {
                return Some(v);
            }
        }
        self.file.lock().unwrap().get(key).cloned()
    }
    fn set(&self, key: &str, value: Option<&str>) {
        let via_keyring = keyring::Entry::new(SERVICE, key).ok().map_or(false, |e| match value {
            Some(v) => e.set_password(v).is_ok(),
            None => {
                let _ = e.delete_credential();
                true
            }
        });
        let mut m = self.file.lock().unwrap();
        match (value, via_keyring) {
            (Some(v), false) => {
                m.insert(key.into(), v.into());
            }
            _ => {
                m.remove(key);
            }
        }
        self.persist(&m);
    }
}

pub struct Secrets(Box<dyn Store>);

impl Secrets {
    pub fn new(store: impl Store + 'static) -> Secrets {
        Secrets(Box::new(store))
    }
    pub fn get(&self, key: &str) -> String {
        self.0.get(key).unwrap_or_default()
    }
    pub fn set(&self, key: &str, value: &str) {
        self.0.set(key, if value.is_empty() { None } else { Some(value) });
    }
    /// The UI's entry point: only the allowlisted keys, value trimmed.
    pub fn set_from_ui(&self, key: &str, value: &str) -> Result<(), String> {
        if !UI_WRITABLE.contains(&key) {
            return Err("Unknown setting".into());
        }
        self.set(key, value.trim());
        Ok(())
    }
}
