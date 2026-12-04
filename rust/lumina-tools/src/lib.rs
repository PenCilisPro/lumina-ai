//! Lumina Code's tools for the desktop app: what the agent can do on this
//! computer. GUI-free on purpose, so it builds and tests anywhere; the Tauri
//! shell (`rust/lumina-desktop`) only adds windows, dialogs and IPC.
//!
//! The JSON these functions take and return is exactly what the UI
//! (`js/agent.js`) already reads from `window.luminaDesktop`.

pub mod computer;
pub mod google;
pub mod secrets;
pub mod tools;

pub use google::Google;
pub use secrets::{KeyringStore, Secrets};
pub use tools::{Describe, ToolCall, ToolResult, Tools};
