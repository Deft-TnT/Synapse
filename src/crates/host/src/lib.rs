use agent_hud_runtime::Runtime;
use std::sync::Arc;
use tauri::Manager;

use agent_hud_hud::{bots, presentation, vendors};

mod activity;
mod appearance;
mod auxiliary;
mod backend;
mod capture;
mod claude_plugin;
mod cli;
mod client_cli;
mod collaboration;
mod coordinator;
mod deepseek_plugin;
mod demo;
pub mod extension;
mod hud;
mod inspect;
mod instance;
mod mcp_clients;
mod messages;
mod phones;
mod picture;
mod placement;
mod requests;
mod screens;
mod service;
mod shell;
mod synapse;
mod system;
mod tools;
mod tray;
mod updates;
mod web_sign_in;
mod window_events;

use service::Service;

/// Immutable process-wide startup mode, shared by Settings, Statistics and every HUD.
#[derive(Clone, Copy, serde::Serialize)]
struct AppState {
    demo: bool,
}

#[tauri::command]
fn startup_mode(state: tauri::State<'_, AppState>) -> AppState {
    *state.inner()
}

#[derive(Clone, Default)]
pub struct HostOptions {
    pub canonical_executable: Option<std::path::PathBuf>,
}
pub fn run_with_context(
    context: tauri::Context<tauri::Wry>,
    extension: Option<Arc<dyn extension::ProductExtension>>,
) {
    run_with_options(context, extension, HostOptions::default())
}
pub fn run_with_options(
    mut context: tauri::Context<tauri::Wry>,
    extension: Option<Arc<dyn extension::ProductExtension>>,
    options: HostOptions,
) {
    agent_hud_runtime::product::select_synapse();
    let arguments = std::env::args().collect::<Vec<_>>();
    if let Some(status) = cli::entry(&arguments) {
        std::process::exit(status);
    }
    if let Some(status) = agent_hud_runtime::hooks::entry(&arguments) {
        std::process::exit(status);
    }
    let demo = demo::wanted(&arguments);
    let mut demo_script = match demo::script(&arguments) {
        Ok(script) => script,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(2);
        }
    };
    agent_hud_runtime::l10n::set_system_languages(&shell::system_languages());
    // The system's language until the stored settings are read.
    agent_hud_runtime::l10n::follow(&serde_json::Value::Null);
    let instance = if demo {
        None
    } else {
        match instance::claim(options.canonical_executable.is_some()) {
            instance::Launch::Run(locks) => Some(locks),
            instance::Launch::HandOver(lock) => {
                if !agent_hud_runtime::instance::hand_over(&lock) {
                    instance::refuse(None);
                }
                std::process::exit(0);
            }
            instance::Launch::Refused(holder) => {
                instance::refuse(holder.as_deref());
                std::process::exit(0);
            }
            instance::Launch::Unavailable(error) => instance::startup_failure(&error),
        }
    };
    // WebView2 can create its profile while Tauri builds the first window, even in demo mode.
    let directory = agent_hud_runtime::local_tools_directory()
        .and_then(|path| agent_hud_runtime::private_directory(&path).map(|()| path))
        .unwrap_or_else(|error| instance::startup_failure(&error));
    if agent_hud_runtime::product::selected()
        && context.config().app.app_directories_override.is_some()
    {
        context.config_mut().app.app_directories_override =
            Some(tauri::utils::config::AppDirectoriesOverride::Root(
                std::path::absolute(&directory)
                    .unwrap_or_else(|error| instance::startup_failure(&error.to_string())),
            ));
    }
    let initial_window = appearance::defer_main(&mut context.config_mut().app.windows);
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Pending::default())
        .manage(appearance::Appearance::load(demo))
        .manage(options.clone())
        .manage(AppState { demo })
        .manage(synapse::DesktopPrefs::load(demo).expect("Synapse desktop preferences"))
        .manage(synapse::main_window::MainWindow::default())
        .manage(synapse::notices::Notices::default())
        .manage(synapse::surfaces::SurfaceWindows::default())
        .manage(collaboration::AgyUsage::default())
        .invoke_handler({
            let commands: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                requests::native_request,
                backend::cached_snapshot,
                startup_mode,
                updates::synapse_update_check,
                updates::synapse_update_install,
                updates::synapse_release_page,
                synapse::geometry::surface_layout,
                synapse::desktop_preferences,
                synapse::geometry::finish_strip_drag,
                synapse::main_window::synapse_main_ready,
                synapse::main_window::synapse_hide_main,
                synapse::notices::synapse_notice,
                synapse::notices::feed::synapse_task_feed,
                synapse::client_launcher,
                synapse::collaboration_receipts,
                collaboration::collaboration_settings,
                collaboration::synapse_agy_usage,
                collaboration::collaboration_auto_open_session,
                collaboration::collaboration_tasks,
                collaboration::collaboration_events,
                collaboration::collaboration_archive_completed,
                appearance::window_appearance,
                requests::presentation_request,
                mcp_clients::native_mcp_clients,
                claude_plugin::native_claude_plugin,
                deepseek_plugin::native_deepseek_plugin,
                picture::picture_payload,
                picture::picture_complete,
                picture::picture_resize,
                capture::native_capture_webview,
                system::native_system_status,
                activity::window_activity,
                hud::hud_monitors,
                hud::hud_geometry,
                hud::hud_report_regions,
                hud::hud_set_depth,
                hud::hud_drag_start,
                hud::hud_text_focus,
                inspect::inspect_request,
                auxiliary::hud_show_main,
                auxiliary::quit_app,
                auxiliary::open_statistics,
                auxiliary::take_statistics_target,
                auxiliary::take_settings_page,
                coordinator::hud_bot_directions,
                coordinator::hud_bot_looked,
                coordinator::hud_update_notice,
                coordinator::open_update,
                web_sign_in::web_sign_in,
            ];
            // A sign-in window shows another site's page: none of Agent
            // HUD's commands answer it, whatever its capabilities say.
            move |invoke| {
                if web_sign_in::foreign(invoke.message.webview_ref().label()) {
                    invoke.resolver.reject("本页面无法调用 Synapse 本地命令");
                    return true;
                }
                commands(invoke)
            }
        })
        .setup(move |app| {
            appearance::open_initial(app.handle(), initial_window.as_ref())?;
            // Hear about the system's shutdown before any background reading
            // starts. Without it the app still runs; helpers just are not held
            // back while Windows ends the session.
            if let Err(error) = shell::prepare(app.handle()) {
                eprintln!("Synapse 会话结束监控: {error}");
            }
            app.manage(system::System::new(app.config().identifier.clone()));
            app.manage(mcp_clients::Clients::default());
            app.manage(claude_plugin::ClaudePlugin::new(
                extension
                    .as_ref()
                    .and_then(|product| product.claude_plugin_paths()),
            )?);
            app.manage(deepseek_plugin::DeepSeekPlugin::new()?);
            claude_plugin::repair_on_launch(app.handle());
            deepseek_plugin::repair_on_launch(app.handle());
            mcp_clients::repair_on_launch(app.handle());
            app.manage(picture::Pictures::default());
            let demo_data = directory.join("demo-run");
            let legacy = if agent_hud_runtime::product::selected() || app.state::<AppState>().demo {
                None
            } else {
                agent_hud_runtime::legacy_preferences()
            };
            let presentation = presentation::Presentation::new(if app.state::<AppState>().demo {
                directory.join("demo")
            } else {
                directory
            })?;
            if let Some(value) = legacy.as_ref().and_then(|v| v.get("presentation")) {
                presentation.seed_if_absent(value)?;
            }
            app.manage(presentation);
            coordinator::prepare(app.handle());
            if let Some(product) = &extension {
                product.setup_native(app.handle())?;
            }
            app.manage(activity::WindowActivity::default());
            activity::notify(app.handle(), "main");
            if app.state::<AppState>().demo {
                // The demo goes through the real Core, in a folder of its own.
                let runtime =
                    agent_hud_runtime::Runtime::demo(demo_data.clone(), demo_script.take())?;
                let service = Service::start(
                    app.handle().clone(),
                    runtime,
                    extension.clone(),
                    demo_data,
                    None,
                )?;
                demo::play(app.handle().clone(), &service);
                app.manage(service);
            } else {
                let mut runtime = Runtime::new_with_preferences(
                    None,
                    true,
                    legacy.as_ref().and_then(|v| v.get("settings")).cloned(),
                )?;
                // Client hooks add to the app; it starts without them, and Settings says what is missing (Open #16).
                if let Some(path) = &options.canonical_executable {
                    if let Err(error) = runtime.delegate_hook_owner(path.clone()) {
                        eprintln!("Synapse 客户端钩子: {error}");
                    }
                }
                let launch_at_login = runtime.launch_at_login_enabled();
                let data = agent_hud_runtime::local_tools_directory()?;
                let service = Service::start(
                    app.handle().clone(),
                    runtime,
                    extension.clone(),
                    data.clone(),
                    None,
                )?;
                if launch_at_login {
                    app.state::<system::System>().register_if_never_registered();
                }
                app.manage(service);
            }

            // A hidden webview may subscribe during setup. Replay the current
            // cache once the service is installed to close the startup race.
            let initialized = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let service = initialized.state::<Service>();
                let backend = service
                    .backend
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                backend.publish_snapshot(&initialized);
            });
            app.manage(hud::HudWindows::default());
            app.manage(auxiliary::AuxiliaryWindows::default());
            app.manage(tray::TrayState::default());
            if agent_hud_runtime::product::selected() {
                synapse::install_tray(app)?;
                synapse::restore_strip(app.handle());
            } else {
                inspect::install(app.handle(), app.state::<AppState>().demo)?;
                tray::install(app)?;
                screens::install(app)?;
                shell::install(app.handle());
                coordinator::start(app.handle())?;
            }
            // Keep the claimed lock throughout setup, but accept handovers
            // only once Settings and every command owner can answer them.
            if let Some(lock) = instance {
                let handle = app.handle().clone();
                app.manage(lock.listen(Arc::new(move || auxiliary::show(&handle))));
            }
            Ok(())
        })
        .on_window_event(window_events::handle)
        .build(context)
        .unwrap_or_else(|error| instance::startup_failure(&error.to_string()))
        .run(|app, event| {
            // The app lives in the menu bar: closing its last window does not quit it.
            if let tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } = &event
            {
                api.prevent_exit();
            }
            if matches!(event, tauri::RunEvent::Exit) {
                coordinator::stop(app);
                if !agent_hud_runtime::product::selected() {
                    screens::shutdown(app);
                    inspect::shutdown(app);
                }
                if let Some(service) = app.try_state::<Service>() {
                    service.stop();
                }
                if let Some(windows) = app.try_state::<hud::HudWindows>() {
                    windows.stop();
                }
            }
            if shell::reopened(&event) {
                auxiliary::show(app);
            }
        });
}
