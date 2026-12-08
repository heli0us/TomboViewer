mod document;
mod ojpeg;
mod printer;
mod sample_gen;
mod tiff_engine;
mod window_state;

use document::{
    AppState, DocumentSnapshot, ExportCompression, SaveResult, SiblingFilesResult, SplitResult,
};
use printer::{DirectPrintRequest, DirectPrintResult, PrinterInfo};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::http::{header, Response, StatusCode};
use tauri::{Emitter, Manager, State};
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

/// OS に登録されているプリンタ一覧を取得
#[tauri::command]
async fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    tauri::async_runtime::spawn_blocking(printer::list_printers)
        .await
        .map_err(|e| format!("プリンタ取得タスクエラー: {e}"))?
}

/// 印刷ダイアログを経由せず、指定プリンタのスプーラーへ直接マルチページ印刷を送信
#[tauri::command]
async fn print_direct(
    state: State<'_, Arc<AppState>>,
    request: DirectPrintRequest,
) -> Result<DirectPrintResult, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let pages = state.resolve_pages_in_order(&request.page_ids);
        printer::print_pages_direct(&state.engine, &pages, &request)
    })
    .await
    .map_err(|e| format!("ダイレクト印刷タスクエラー: {e}"))?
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

/// フォルダタブを開いた時だけ非同期で同一フォルダ内TIFF一覧を取得（大量ファイルでも本体動作を阻害しない）
#[tauri::command]
async fn list_sibling_files(file_path: String) -> Result<SiblingFilesResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(document::list_sibling_tiffs_fast(Path::new(&file_path), 500))
    })
    .await
    .map_err(|e| format!("フォルダ一覧取得エラー: {e}"))?
}

/// 起動引数や関連付けオープンで保留中のファイルパスを取り出す（フロントエンド初期化時に呼ぶ）
#[tauri::command]
fn take_pending_open_files(state: State<'_, Arc<AppState>>) -> Vec<String> {
    state.take_pending_open_paths()
}

/// 引数配列から実在する TIFF ファイル (.tif / .tiff) の絶対パスを抽出（UNCネットワークパス対応）
fn extract_tiff_paths_from_args<I, S>(args: I, cwd: Option<&Path>) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut out = Vec::new();
    for raw in args {
        let s = raw.as_ref().trim().trim_matches('"').trim();
        if s.is_empty() || s.starts_with('-') {
            continue;
        }
        let candidate = PathBuf::from(s);
        let is_unc = s.starts_with(r"\\");
        let resolved = if candidate.is_absolute() || is_unc {
            candidate
        } else if let Some(base) = cwd {
            base.join(candidate)
        } else {
            std::env::current_dir()
                .map(|d| d.join(&candidate))
                .unwrap_or(candidate)
        };
        let is_tiff = resolved
            .extension()
            .and_then(|e| e.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("tif") || ext.eq_ignore_ascii_case("tiff"))
            .unwrap_or(false);
        if !is_tiff {
            continue;
        }
        if !resolved.is_file() {
            continue;
        }
        let path_str = resolved.to_string_lossy().into_owned();
        if !out.contains(&path_str) {
            out.push(path_str);
        }
    }
    out
}

/// 外部（関連付けダブルクリック / ショートカットD&D / Dock D&D）から渡されたファイルをフロントエンドへ配信
fn dispatch_external_open(app: &tauri::AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    let state = app.state::<Arc<AppState>>();
    if state.is_frontend_ready() {
        let _ = app.emit("open-files-requested", paths);
    } else {
        state.push_pending_open_paths(paths);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = Arc::new(AppState::new());

    let mut builder = tauri::Builder::default();

    // 2重起動を防ぎ、Windows/Linux で別ファイルを開いたりショートカットへD&Dした際に既存ウィンドウへ転送
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let cwd_path = if cwd.is_empty() {
                None
            } else {
                Some(PathBuf::from(&cwd))
            };
            let paths = extract_tiff_paths_from_args(argv.iter().skip(1), cwd_path.as_deref());
            if !paths.is_empty() {
                dispatch_external_open(app, paths);
            } else if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .manage(Arc::clone(&app_state))
        .setup(|app| {
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;

            // 起動時コマンドライン引数（ダブルクリック / ショートカットへのD&D）を取り込む
            let initial_paths = extract_tiff_paths_from_args(std::env::args().skip(1), None);
            if !initial_paths.is_empty() {
                app.state::<Arc<AppState>>()
                    .push_pending_open_paths(initial_paths);
            }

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
            list_printers,
            print_direct,
            list_sibling_files,
            set_window_theme,
            take_pending_open_files,
        ])
        .build(tauri::generate_context!())
        .expect("TomboViewer の構築に失敗しました");

    app.run(|_app_handle, _event| {
        // macOS: Finder でのダブルクリックや Dock アイコンへのドラッグ＆ドロップを受信
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = _event {
            let paths: Vec<String> = urls
                .into_iter()
                .filter_map(|u| u.to_file_path().ok())
                .filter(|p| {
                    p.is_file()
                        && p.extension()
                            .and_then(|e| e.to_str())
                            .map(|ext| {
                                ext.eq_ignore_ascii_case("tif") || ext.eq_ignore_ascii_case("tiff")
                            })
                            .unwrap_or(false)
                })
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            if !paths.is_empty() {
                dispatch_external_open(_app_handle, paths);
            }
        }
    });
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    #[test]
    fn test_extract_tiff_paths_from_args() {
        let dir = std::env::temp_dir().join(format!("tombo_args_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let f1 = dir.join("scan 01.tif");
        let f2 = dir.join("図面.TIFF");
        let f3 = dir.join("readme.txt");
        fs::write(&f1, b"dummy").unwrap();
        fs::write(&f2, b"dummy").unwrap();
        fs::write(&f3, b"dummy").unwrap();

        let args = vec![
            "--flag".to_string(),
            f1.to_string_lossy().into_owned(),
            "図面.TIFF".to_string(), // 相対パスを cwd で解決
            f3.to_string_lossy().into_owned(), // 非TIFFは除外
            f1.to_string_lossy().into_owned(), // 重複は除外
            dir.join("missing.tif").to_string_lossy().into_owned(), // 存在しないパスは除外
        ];

        let extracted = extract_tiff_paths_from_args(&args, Some(&dir));
        assert_eq!(extracted.len(), 2);
        assert_eq!(extracted[0], f1.to_string_lossy().as_ref());
        assert_eq!(extracted[1], f2.to_string_lossy().as_ref());

        let _ = fs::remove_dir_all(&dir);
    }
}
