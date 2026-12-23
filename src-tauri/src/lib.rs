mod analyzer;
mod commands;
mod types;

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![commands::analyze_pcm])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
