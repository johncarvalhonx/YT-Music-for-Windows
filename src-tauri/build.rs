fn main() {
    // commands the page (theme.js) may call: current track, window buttons and Real Glass; the permission lives in capabilities/
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["ytm_state", "ytm_win", "ytm_real_glass", "ytm_art", "ytm_splash"])),
    )
    .expect("tauri-build failed");
}
