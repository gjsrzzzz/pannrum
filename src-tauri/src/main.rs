#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
#[cfg(windows)]
use std::os::windows::process::CommandExt;

struct Engine(Mutex<Option<Child>>);

fn main() {
    let app = tauri::Builder::default()
        .setup(|app| {
            // Node's main-module resolver does not accept Windows verbatim path prefixes.
            let resources = app.path().resource_dir()?;
            let runtime = std::path::PathBuf::from(resources.to_string_lossy().trim_start_matches("\\\\?\\")).join("runtime");
            let data = std::env::var_os("PANNRUM_DESKTOP_DATA").map(std::path::PathBuf::from).unwrap_or(app.path().app_local_data_dir()?);
            let mut command = Command::new(runtime.join("node.exe"));
            command.current_dir(&runtime).arg("host.cjs")
                .arg("--public").arg(runtime.join("host-public"))
                .arg("--plugins").arg(runtime.join("plugins"))
                .arg("--data").arg(data)
                .arg("--parent")
                .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
            #[cfg(windows)]
            command.creation_flags(0x08000000);
            let mut child = command.spawn()?;
            let stdout = child.stdout.take().ok_or("Host stdout unavailable")?;
            let (sender, receiver) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let mut line = String::new();
                let result = BufReader::new(stdout).read_line(&mut line).map(|_| line);
                let _ = sender.send(result);
            });
            // Drain diagnostics so the child cannot block on a full pipe.
            if let Some(stderr) = child.stderr.take() {
                std::thread::spawn(move || { for line in BufReader::new(stderr).lines().map_while(Result::ok) { eprintln!("{line}"); } });
            }
            let startup = receiver.recv_timeout(std::time::Duration::from_secs(45));
            let url = match startup {
                Ok(Ok(line)) => serde_json::from_str::<serde_json::Value>(&line).ok().and_then(|v| v["url"].as_str().map(String::from)),
                _ => None,
            };
            let Some(url) = url else { let _ = child.kill(); return Err("The local Pannrum host could not start".into()); };
            let parsed: tauri::Url = url.parse()?;
            if parsed.scheme() != "http" || parsed.host_str() != Some("127.0.0.1") { let _ = child.kill(); return Err("Invalid local host address".into()); }
            app.manage(Engine(Mutex::new(Some(child))));
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(parsed))
                .title("Pannrum").inner_size(1440.0, 940.0).min_inner_size(900.0, 650.0)
                .decorations(false)
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Unable to start Pannrum");
    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(engine) = handle.try_state::<Engine>() {
                if let Ok(mut child) = engine.0.lock() {
                    if let Some(mut process) = child.take() { let _ = process.kill(); let _ = process.wait(); }
                }
            }
        }
    });
}
