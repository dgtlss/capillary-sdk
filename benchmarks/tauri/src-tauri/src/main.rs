use std::sync::atomic::{AtomicU64, Ordering};

static COUNT: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
fn read() -> u64 {
    COUNT.load(Ordering::Relaxed)
}

#[tauri::command]
fn increment() -> u64 {
    COUNT.fetch_add(1, Ordering::Relaxed) + 1
}

#[tauri::command]
fn report(result: String) {
    println!("BENCH {result}");
}

fn main() {
    tauri::Builder::default()
        .activate_ignoring_other_apps(!std::env::args().any(|arg| arg == "--background"))
        .invoke_handler(tauri::generate_handler![read, increment, report])
        .run(tauri::generate_context!())
        .expect("could not run counter");
}
