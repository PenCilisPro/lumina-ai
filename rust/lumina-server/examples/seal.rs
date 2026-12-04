//! `cargo run -p lumina-server --example seal` prints a value sealed with the
//! test key, so a script can check that Node opens what Rust sealed.
fn main() {
    let key = lumina_server::connectors::crypto_key("test-key-test-key-test-key-test-key-0123").unwrap();
    println!("{}", lumina_server::connectors::seal_with(&key, "from-rust ✓ ünï"));
}
