mod discovery;
mod importer;
mod model;
mod scoring;
mod store;
mod timestamp;
mod trails;
mod validation;

#[cfg(test)]
mod discovery_store_tests;
#[cfg(test)]
mod regression_tests;

use std::{fs, io};

#[cfg(debug_assertions)]
fn resolve_dev_workspace_dir(
    normal_data_dir: &std::path::Path,
    requested: Option<&std::ffi::OsStr>,
    temp_root: &std::path::Path,
) -> io::Result<std::path::PathBuf> {
    let Some(requested) = requested else {
        return Ok(normal_data_dir.to_path_buf());
    };
    let directory = std::path::PathBuf::from(requested);
    let named_for_acceptance = directory
        .file_name()
        .and_then(|part| part.to_str())
        .is_some_and(|part| part.starts_with("epoch-acceptance-"));
    if !directory.is_absolute()
        || !directory.starts_with(temp_root)
        || directory.starts_with(normal_data_dir)
        || !named_for_acceptance
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "EPOCH_DEV_DATA_DIR must be an absolute, clearly named epoch-acceptance-* directory under the current system temporary directory",
        ));
    }
    if directory.exists() && fs::symlink_metadata(&directory)?.file_type().is_symlink() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "EPOCH_DEV_DATA_DIR must not be a directory symlink",
        ));
    }
    Ok(directory)
}

#[cfg(all(test, debug_assertions))]
mod dev_workspace_tests {
    use super::resolve_dev_workspace_dir;
    use std::ffi::OsStr;

    #[test]
    fn accepts_only_explicit_temporary_development_profiles() {
        let temp = std::env::temp_dir();
        let default = temp.join("normal-epoch-workspace");
        let isolated = temp.join("epoch-acceptance-local-20261007");
        assert_eq!(
            resolve_dev_workspace_dir(&default, Some(isolated.as_os_str()), &temp).unwrap(),
            isolated
        );
        assert_eq!(
            resolve_dev_workspace_dir(&default, None, &temp).unwrap(),
            default
        );
        assert!(resolve_dev_workspace_dir(&default, Some(OsStr::new("relative")), &temp).is_err());
        assert!(resolve_dev_workspace_dir(&default, Some(default.as_os_str()), &temp).is_err());
        let outside = temp.parent().unwrap_or(&temp).join("not-epoch-acceptance");
        assert!(resolve_dev_workspace_dir(&default, Some(outside.as_os_str()), &temp).is_err());
    }
}

use crate::timestamp::now;
use parking_lot::Mutex;
use tauri::{Manager, State};

use crate::{
    model::{
        Claim, ConnectionSuggestion, CreateClaimInput, CreateEvidenceInput, CreateNodeInput,
        CreateTimelineInput, DiscoverConnectionsInput, DiscoveryReport, EpochDataset, EpochNode,
        Evidence, ImportPreview, ImportReport, MergeNodesInput, MergeNodesReport, PathQuery,
        PathResult, Timeline, TimelineView, TrailQuery, TrailResult, UpdateClaimInput,
        UpdateEvidenceInput, UpdateNodeInput, UpdateTimelineInput, WorkspaceSnapshot,
    },
    store::EpochStore,
};

struct AppState {
    store: Mutex<EpochStore>,
}

#[tauri::command]
fn get_workspace(state: State<'_, AppState>) -> Result<WorkspaceSnapshot, String> {
    state.store.lock().workspace()
}

#[tauri::command]
fn get_timeline_view(
    timeline_id: String,
    state: State<'_, AppState>,
) -> Result<TimelineView, String> {
    state.store.lock().timeline_view(&timeline_id)
}

#[tauri::command]
fn get_trail(query: TrailQuery, state: State<'_, AppState>) -> Result<TrailResult, String> {
    validation::trail(&query)?;
    trails::build_trail(&state.store.lock().workspace()?, &query)
}

#[tauri::command]
fn find_path(query: PathQuery, state: State<'_, AppState>) -> Result<PathResult, String> {
    validation::path(&query)?;
    trails::find_path(&state.store.lock().workspace()?, &query)
}

#[tauri::command]
fn create_node(input: CreateNodeInput, state: State<'_, AppState>) -> Result<EpochNode, String> {
    validation::create_node(&input)?;
    state.store.lock().create_node(input)
}

#[tauri::command]
fn update_node(
    node_id: String,
    input: UpdateNodeInput,
    state: State<'_, AppState>,
) -> Result<EpochNode, String> {
    validation::update_node(&input)?;
    state.store.lock().update_node(&node_id, input)
}

#[tauri::command]
fn merge_nodes(
    input: MergeNodesInput,
    state: State<'_, AppState>,
) -> Result<MergeNodesReport, String> {
    if input.primary_node_id.trim().is_empty() || input.duplicate_node_id.trim().is_empty() {
        return Err("Both merge node IDs are required.".into());
    }
    state.store.lock().merge_nodes(input)
}

#[tauri::command]
fn create_claim(input: CreateClaimInput, state: State<'_, AppState>) -> Result<Claim, String> {
    validation::create_claim(&input)?;
    state.store.lock().create_claim(input)
}

#[tauri::command]
fn update_claim(
    claim_id: String,
    input: UpdateClaimInput,
    state: State<'_, AppState>,
) -> Result<Claim, String> {
    validation::update_claim(&input)?;
    state.store.lock().update_claim(&claim_id, input)
}

#[tauri::command]
fn create_evidence(
    claim_id: String,
    input: CreateEvidenceInput,
    state: State<'_, AppState>,
) -> Result<Evidence, String> {
    validation::evidence(&input)?;
    state.store.lock().create_evidence(&claim_id, input)
}

#[tauri::command]
fn update_evidence(
    claim_id: String,
    evidence_id: String,
    input: UpdateEvidenceInput,
    state: State<'_, AppState>,
) -> Result<Evidence, String> {
    validation::evidence(&input)?;
    state
        .store
        .lock()
        .update_evidence(&claim_id, &evidence_id, input)
}

#[tauri::command]
fn delete_evidence(
    claim_id: String,
    evidence_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.store.lock().delete_evidence(&claim_id, &evidence_id)
}

#[tauri::command]
fn create_timeline(
    input: CreateTimelineInput,
    state: State<'_, AppState>,
) -> Result<Timeline, String> {
    let mut store = state.store.lock();
    let snapshot = store.workspace()?;
    validation::timeline(&input, &snapshot, None)?;
    store.create_timeline(input)
}

#[tauri::command]
fn update_timeline(
    timeline_id: String,
    input: UpdateTimelineInput,
    state: State<'_, AppState>,
) -> Result<Timeline, String> {
    let mut store = state.store.lock();
    let snapshot = store.workspace()?;
    validation::timeline(&input, &snapshot, Some(&timeline_id))?;
    store.update_timeline(&timeline_id, input)
}

#[tauri::command]
fn delete_node(node_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.store.lock().delete_node(&node_id)
}
#[tauri::command]
fn delete_claim(claim_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.store.lock().delete_claim(&claim_id)
}
#[tauri::command]
fn delete_timeline(timeline_id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.store.lock().delete_timeline(&timeline_id)
}

#[tauri::command]
fn preview_import(
    dataset: EpochDataset,
    state: State<'_, AppState>,
) -> Result<ImportPreview, String> {
    state.store.lock().preview_import(dataset)
}

#[tauri::command]
fn commit_import(review_id: String, state: State<'_, AppState>) -> Result<ImportReport, String> {
    state.store.lock().commit_import(&review_id)
}

#[tauri::command]
fn discard_import(review_id: String, state: State<'_, AppState>) {
    state.store.lock().discard_import(&review_id);
}

#[tauri::command]
fn compare_timelines(
    left_id: String,
    right_id: String,
    state: State<'_, AppState>,
) -> Result<(TimelineView, TimelineView), String> {
    let snapshot = state.store.lock().workspace()?;
    Ok((
        trails::resolve_timeline(&snapshot, &left_id)?,
        trails::resolve_timeline(&snapshot, &right_id)?,
    ))
}

#[tauri::command]
async fn discover_connections(
    input: DiscoverConnectionsInput,
    app: tauri::AppHandle,
) -> Result<DiscoveryReport, String> {
    validation::fraction(input.min_score, "Discovery similarity floor")?;
    if input.max_suggestions == 0 || input.max_suggestions > 5000 {
        return Err("Discovery candidate limit must be between 1 and 5000.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>()
            .store
            .lock()
            .discover_connections(input)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn backup_workspace(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let choice = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Back up EPOCH workspace")
            .add_filter("SQLite backup", &["sqlite3"])
            .set_file_name("epoch-backup.sqlite3")
            .blocking_save_file();
        let Some(choice) = choice else {
            return Ok(None);
        };
        let destination = choice.into_path().map_err(|err| err.to_string())?;
        window
            .state::<AppState>()
            .store
            .lock()
            .backup_to_new(&destination)?;
        Ok(Some(destination.display().to_string()))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
fn export_dataset(state: State<'_, AppState>) -> Result<EpochDataset, String> {
    state.store.lock().export_dataset()
}

#[tauri::command]
fn export_timeline_dataset(
    timeline_id: String,
    state: State<'_, AppState>,
) -> Result<EpochDataset, String> {
    let store = state.store.lock();
    let view = store.timeline_view(&timeline_id)?;
    let root = view
        .timelines
        .iter()
        .find(|timeline| timeline.id == timeline_id)
        .ok_or_else(|| "Timeline not found in resolved view.".to_string())?;
    Ok(EpochDataset {
        schema: "nobodyworld.epoch".into(),
        version: 1,
        title: root.title.clone(),
        description: root.description.clone(),
        exported_at: now(),
        nodes: view.nodes,
        claims: view.claims,
        timelines: view.timelines,
    })
}

#[tauri::command]
fn erase_all(state: State<'_, AppState>) -> Result<(), String> {
    state.store.lock().erase_all()
}

#[tauri::command]
fn accept_suggestion(
    suggestion_id: String,
    relation: String,
    confidence: f64,
    state: State<'_, AppState>,
) -> Result<Claim, String> {
    validation::relation(&relation)?;
    validation::fraction(confidence, "Claim confidence")?;
    state
        .store
        .lock()
        .accept_suggestion(&suggestion_id, relation, confidence)
}

#[tauri::command]
fn dismiss_suggestion(
    suggestion_id: String,
    state: State<'_, AppState>,
) -> Result<ConnectionSuggestion, String> {
    state.store.lock().dismiss_suggestion(&suggestion_id)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .setup(|app| {
            let app_data = app.path().app_data_dir().map_err(|error| {
                io::Error::other(format!("Could not resolve app data directory: {error}"))
            })?;
            // Development-only disposable SQLite storage. Release binaries cannot
            // read or honor EPOCH_DEV_DATA_DIR. Never redirect the owner's normal DB.
            #[cfg(debug_assertions)]
            let app_data = resolve_dev_workspace_dir(
                &app_data,
                std::env::var_os("EPOCH_DEV_DATA_DIR").as_deref(),
                &std::env::temp_dir(),
            )?;
            fs::create_dir_all(&app_data).map_err(|error| {
                io::Error::other(format!("Could not create app data directory: {error}"))
            })?;
            let store =
                EpochStore::open(&app_data.join("epoch.sqlite3")).map_err(io::Error::other)?;
            app.manage(AppState {
                store: Mutex::new(store),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_workspace,
            get_timeline_view,
            get_trail,
            find_path,
            create_node,
            update_node,
            merge_nodes,
            create_claim,
            update_claim,
            create_evidence,
            update_evidence,
            delete_evidence,
            create_timeline,
            update_timeline,
            delete_node,
            delete_claim,
            delete_timeline,
            preview_import,
            commit_import,
            discard_import,
            compare_timelines,
            discover_connections,
            export_dataset,
            backup_workspace,
            export_timeline_dataset,
            erase_all,
            accept_suggestion,
            dismiss_suggestion,
        ])
        .run(tauri::generate_context!())
        .expect("error while running EPOCH");
}
