mod document;
mod ojpeg;
mod sample_gen;
mod tiff_engine;
mod window_state;

use document::{AppState, DocumentSnapshot, ExportCompression, SaveResult, SplitResult};
use std::sync::Arc;
use tauri::http::{header, Response, StatusCode};
use tauri::{Manager, State};
use tiff_engine::CacheStats;

#[tauri::command]
async fn open_files(
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<DocumentSnapshot, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state.open_files(paths))
        .await
        .map_err(|e| format!("バックグラウンドタスクエラー: {e}"))?
}

#[tauri::command]
fn close_document(state: State<'_, Arc<AppState>>) -> DocumentSnapshot {
    state.close_document()
}

#[tauri::command]
fn get_document(state: State<'_, Arc<AppState>>) -> DocumentSnapshot {
    state.get_snapshot()
}

#[tauri::command]
async fn merge_files(
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
    insert_index: Option<usize>,
) -> Result<DocumentSnapshot, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state.merge_files(paths, insert_index))
        .await
        .map_err(|e| format!("バックグラウンドタスクエラー: {e}"))?
}

#[tauri::command]
fn move_pages(
    state: State<'_, Arc<AppState>>,
    page_ids: Vec<String>,
    target_index: usize,
) -> Result<DocumentSnapshot, String> {
    state.move_pages(page_ids, target_index)
}

#[tauri::command]
fn delete_pages(
    state: State<'_, Arc<AppState>>,
    page_ids: Vec<String>,
) -> Result<DocumentSnapshot, String> {
    state.delete_pages(page_ids)
}

#[tauri::command]
fn duplicate_pages(
    state: State<'_, Arc<AppState>>,
    page_ids: Vec<String>,
) -> Result<DocumentSnapshot, String> {
    state.duplicate_pages(page_ids)
}

#[tauri::command]
fn rotate_pages(
    state: State<'_, Arc<AppState>>,
    page_ids: Vec<String>,
    delta_deg: i32,
) -> Result<DocumentSnapshot, String> {
    state.rotate_pages(page_ids, delta_deg)
}

#[tauri::command]
fn reverse_pages(state: State<'_, Arc<AppState>>) -> Result<DocumentSnapshot, String> {
    state.reverse_pages()
}

#[tauri::command]
fn undo_edit(state: State<'_, Arc<AppState>>) -> DocumentSnapshot {
    state.undo()
}

#[tauri::command]
fn redo_edit(state: State<'_, Arc<AppState>>) -> DocumentSnapshot {
    state.redo()
}

#[tauri::command]
fn prefetch_around(
    state: State<'_, Arc<AppState>>,
    center_index: usize,
    radius: Option<usize>,
) {
    state.prefetch_around(center_index, radius.unwrap_or(4));
}

#[tauri::command]
fn get_cache_stats(state: State<'_, Arc<AppState>>) -> CacheStats {
    state.cache_stats()
}

#[tauri::command]
async fn save_document(
    state: State<'_, Arc<AppState>>,
    dest_path: Option<String>,
    compression: Option<ExportCompression>,
) -> Result<SaveResult, String> {
    let state = Arc::clone(&state);
    let comp = compression.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || state.save_document(dest_path, comp))
        .await
        .map_err(|e| format!("保存処理エラー: {e}"))?
}

#[tauri::command]
async fn export_selected_pages(
    state: State<'_, Arc<AppState>>,
    page_ids: Vec<String>,
    dest_path: String,
    compression: Option<ExportCompression>,
) -> Result<SplitResult, String> {
    let state = Arc::clone(&state);
    let comp = compression.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        state.export_selected_pages(page_ids, dest_path, comp)
    })
    .await
    .map_err(|e| format!("抽出保存エラー: {e}"))?
}

#[tauri::command]
async fn split_at_index(
    state: State<'_, Arc<AppState>>,
    split_index: usize,
    output_dir: String,
    base_name: String,
    compression: Option<ExportCompression>,
) -> Result<SplitResult, String> {
    let state = Arc::clone(&state);
    let comp = compression.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        state.split_at_index(split_index, output_dir, base_name, comp)
    })
    .await
    .map_err(|e| format!("2分割保存エラー: {e}"))?
}

#[tauri::command]
async fn split_every_n(
    state: State<'_, Arc<AppState>>,
    pages_per_file: usize,
    output_dir: String,
    base_name: String,
    compression: Option<ExportCompression>,
) -> Result<SplitResult, String> {
    let state = Arc::clone(&state);
    let comp = compression.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        state.split_every_n(pages_per_file, output_dir, base_name, comp)
    })
    .await
    .map_err(|e| format!("連番分割エラー: {e}"))?
}

/// 動作体験用サンプルマルチページTIFF（20ページ）を生成してそのまま開く
#[tauri::command]
async fn create_and_open_sample(
    state: State<'_, Arc<AppState>>,
    page_count: Option<usize>,
) -> Result<DocumentSnapshot, String> {
    let state = Arc::clone(&state);
    let pages = page_count.unwrap_or(20).clamp(1, 200);
    tauri::async_runtime::spawn_blocking(move || {
        let dir = std::env::temp_dir().join("TomboViewerSamples");
        let path = dir.join(format!("sample_scan_{pages}pages.tif"));
        sample_gen::generate_sample_multipage_tiff(&path, pages)?;
        state.open_files(vec![path.to_string_lossy().into_owned()])
    })
    .await
    .map_err(|e| format!("サンプル生成エラー: {e}"))?
}

/// ネイティブ印刷ダイアログを起動（macOS NSPrintOperation / Windows / Linux 対応）
#[tauri::command]
fn print_webview(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .print()
        .map_err(|e| format!("印刷ダイアログの起動に失敗しました: {e}"))
}

/// ウィンドウのネイティブテーマ（ライト / ダーク / システム連動）を同期
#[tauri::command]
fn set_window_theme(window: tauri::WebviewWindow, theme: String) -> Result<(), String> {
    let target = match theme.as_str() {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    };
    window
        .set_theme(target)
        .map_err(|e| format!("ウィンドウテーマの適用に失敗しました: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = Arc::new(AppState::new());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .manage(Arc::clone(&app_state))
        .setup(|app| {
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                {
                    let _ = window.set_decorations(false);
                }
                window_state::setup_window_state_persistence(&window);
            }
            Ok(())
        })
        // 非同期カスタムプロトコル: Base64変換ゼロで超高速バイナリ画像配信
        .register_asynchronous_uri_scheme_protocol("tiffimg", move |ctx, request, responder| {
            let state = Arc::clone(ctx.app_handle().state::<Arc<AppState>>().inner());
            let uri_path = request.uri().path().to_string();
            let query = request.uri().query().unwrap_or("").to_string();

            rayon::spawn(move || {
                let segments: Vec<&str> = uri_path
                    .trim_start_matches('/')
                    .split('/')
                    .filter(|s| !s.is_empty())
                    .collect();

                let response = match segments.as_slice() {
                    ["page", sid, pidx] => {
                        let rot = parse_query_u32(&query, "rot").unwrap_or(0) as u16;
                        match (sid.parse::<u64>(), pidx.parse::<usize>()) {
                            (Ok(source_id), Ok(page_index)) => {
                                match state.engine.get_full_page_rotated(source_id, page_index, rot) {
                                    Ok(asset) => Response::builder()
                                        .status(StatusCode::OK)
                                        .header(header::CONTENT_TYPE, asset.mime)
                                        .header(header::CACHE_CONTROL, "public, max-age=3600")
                                        .header("Access-Control-Allow-Origin", "*")
                                        .header("X-Decode-Ms", asset.decode_ms.to_string())
                                        .header("X-Cache-Hit", if asset.cache_hit { "1" } else { "0" })
                                        .body(asset.bytes.as_ref().clone())
                                        .unwrap(),
                                    Err(err) => error_response(StatusCode::INTERNAL_SERVER_ERROR, err),
                                }
                            }
                            _ => error_response(StatusCode::BAD_REQUEST, "不正なページ指定".into()),
                        }
                    }
                    ["thumb", sid, pidx] => {
                        let max_dim = parse_query_u32(&query, "size").unwrap_or(360);
                        match (sid.parse::<u64>(), pidx.parse::<usize>()) {
                            (Ok(source_id), Ok(page_index)) => {
                                match state.engine.get_thumbnail(source_id, page_index, max_dim) {
                                    Ok(asset) => Response::builder()
                                        .status(StatusCode::OK)
                                        .header(header::CONTENT_TYPE, asset.mime)
                                        .header(header::CACHE_CONTROL, "public, max-age=3600")
                                        .header("Access-Control-Allow-Origin", "*")
                                        .header("X-Decode-Ms", asset.decode_ms.to_string())
                                        .header("X-Cache-Hit", if asset.cache_hit { "1" } else { "0" })
                                        .body(asset.bytes.as_ref().clone())
                                        .unwrap(),
                                    Err(err) => error_response(StatusCode::INTERNAL_SERVER_ERROR, err),
                                }
                            }
                            _ => error_response(StatusCode::BAD_REQUEST, "不正なサムネイル指定".into()),
                        }
                    }
                    _ => error_response(StatusCode::NOT_FOUND, "不明なエンドポイント".into()),
                };

                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            open_files,
            close_document,
            get_document,
            merge_files,
            move_pages,
            delete_pages,
            duplicate_pages,
            rotate_pages,
            reverse_pages,
            undo_edit,
            redo_edit,
            prefetch_around,
            get_cache_stats,
            save_document,
            export_selected_pages,
            split_at_index,
            split_every_n,
            create_and_open_sample,
            print_webview,
            set_window_theme,
        ])
        .run(tauri::generate_context!())
        .expect("TomboViewer の起動に失敗しました");
}

fn error_response(status: StatusCode, msg: String) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header("Access-Control-Allow-Origin", "*")
        .body(msg.into_bytes())
        .unwrap()
}

fn parse_query_u32(query: &str, key: &str) -> Option<u32> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return v.parse::<u32>().ok();
            }
        }
    }
    None
}
