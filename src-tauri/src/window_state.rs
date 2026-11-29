use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

const MIN_WIDTH: u32 = 900;
const MIN_HEIGHT: u32 = 600;

/// 永続化するウィンドウ状態（物理ピクセル基準）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedWindowState {
    pub width: u32,
    pub height: u32,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub maximized: bool,
}

impl Default for SavedWindowState {
    fn default() -> Self {
        Self {
            width: 1360,
            height: 860,
            x: None,
            y: None,
            maximized: false,
        }
    }
}

struct Tracker {
    path: PathBuf,
    state: SavedWindowState,
    last_saved: Instant,
    dirty: bool,
}

impl Tracker {
    fn save_now(&mut self) {
        if let Some(parent) = self.path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&self.state) {
            let tmp = self.path.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                if fs::rename(&tmp, &self.path).is_err() {
                    let _ = fs::write(&self.path, &json);
                    let _ = fs::remove_file(&tmp);
                }
            }
        }
        self.last_saved = Instant::now();
        self.dirty = false;
    }
}

/// ウィンドウ状態の保存先パスを取得
fn state_file_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("window-state.json"))
}

/// 保存済みウィンドウ状態を読み込み
fn load_state(path: &PathBuf) -> Option<SavedWindowState> {
    let content = fs::read_to_string(path).ok()?;
    let mut parsed: SavedWindowState = serde_json::from_str(&content).ok()?;
    parsed.width = parsed.width.max(MIN_WIDTH);
    parsed.height = parsed.height.max(MIN_HEIGHT);
    Some(parsed)
}

/// 指定座標・サイズが接続中モニタの可視領域と交差するか判定
fn is_position_visible_on_monitors(
    window: &WebviewWindow,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    let margin = 80i32;
    let win_right = x.saturating_add(w as i32);
    let win_bottom = y.saturating_add(h as i32);

    monitors.iter().any(|m| {
        let mp = m.position();
        let ms = m.size();
        let mon_right = mp.x.saturating_add(ms.width as i32);
        let mon_bottom = mp.y.saturating_add(ms.height as i32);

        // タイトルバー付近（上端）がモニタ内にあり、横方向にも十分見えていること
        win_right > mp.x + margin
            && x < mon_right - margin
            && y >= mp.y - 20
            && y < mon_bottom - margin
            && win_bottom > mp.y + margin
    })
}

/// 起動時に保存済みウィンドウサイズ・位置を復元し、イベント監視で自動記憶する
pub fn setup_window_state_persistence(window: &WebviewWindow) {
    let Some(path) = state_file_path(window.app_handle()) else {
        let _ = window.show();
        return;
    };

    let initial = if let Some(saved) = load_state(&path) {
        let _ = window.set_size(PhysicalSize::new(saved.width, saved.height));
        if let (Some(x), Some(y)) = (saved.x, saved.y) {
            if is_position_visible_on_monitors(window, x, y, saved.width, saved.height) {
                let _ = window.set_position(PhysicalPosition::new(x, y));
            } else {
                let _ = window.center();
            }
        }
        if saved.maximized {
            let _ = window.maximize();
        }
        saved
    } else {
        let mut s = SavedWindowState::default();
        if let Ok(sz) = window.inner_size() {
            s.width = sz.width.max(MIN_WIDTH);
            s.height = sz.height.max(MIN_HEIGHT);
        }
        if let Ok(pos) = window.outer_position() {
            s.x = Some(pos.x);
            s.y = Some(pos.y);
        }
        s
    };

    // 復元完了後にウィンドウを表示することで起動時のリサイズチラつきをゼロにする
    let _ = window.show();

    let tracker = Arc::new(Mutex::new(Tracker {
        path,
        state: initial,
        last_saved: Instant::now() - Duration::from_secs(10),
        dirty: false,
    }));

    let win_handle = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(size) => {
            if size.width == 0 || size.height == 0 {
                return;
            }
            let is_min = win_handle.is_minimized().unwrap_or(false);
            if is_min {
                return;
            }
            let is_max = win_handle.is_maximized().unwrap_or(false);
            let mut t = tracker.lock();
            t.state.maximized = is_max;
            if !is_max {
                t.state.width = size.width.max(MIN_WIDTH);
                t.state.height = size.height.max(MIN_HEIGHT);
                if let Ok(pos) = win_handle.outer_position() {
                    t.state.x = Some(pos.x);
                    t.state.y = Some(pos.y);
                }
            }
            t.dirty = true;
            if t.last_saved.elapsed() >= Duration::from_millis(300) {
                t.save_now();
            }
        }
        WindowEvent::Moved(pos) => {
            let is_min = win_handle.is_minimized().unwrap_or(false);
            let is_max = win_handle.is_maximized().unwrap_or(false);
            if is_min || is_max {
                return;
            }
            let mut t = tracker.lock();
            t.state.x = Some(pos.x);
            t.state.y = Some(pos.y);
            t.dirty = true;
            if t.last_saved.elapsed() >= Duration::from_millis(300) {
                t.save_now();
            }
        }
        WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
            let mut t = tracker.lock();
            if let Ok(is_max) = win_handle.is_maximized() {
                t.state.maximized = is_max;
                if !is_max && !win_handle.is_minimized().unwrap_or(false) {
                    if let Ok(sz) = win_handle.inner_size() {
                        if sz.width > 0 && sz.height > 0 {
                            t.state.width = sz.width.max(MIN_WIDTH);
                            t.state.height = sz.height.max(MIN_HEIGHT);
                        }
                    }
                    if let Ok(pos) = win_handle.outer_position() {
                        t.state.x = Some(pos.x);
                        t.state.y = Some(pos.y);
                    }
                }
            }
            t.save_now();
        }
        WindowEvent::Focused(false) => {
            // フォーカス離脱時にも未保存変更があれば確定保存（Cmd+Q 対策）
            let mut t = tracker.lock();
            if t.dirty {
                t.save_now();
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn test_window_state_roundtrip_and_min_clamp() {
        let tmp = std::env::temp_dir().join(format!("tombo_win_state_{}.json", Uuid::new_v4()));
        let mut tracker = Tracker {
            path: tmp.clone(),
            state: SavedWindowState {
                width: 1680,
                height: 1020,
                x: Some(120),
                y: Some(80),
                maximized: false,
            },
            last_saved: Instant::now(),
            dirty: true,
        };
        tracker.save_now();

        let loaded = load_state(&tmp).expect("保存済みウィンドウ状態の読み込みに成功すること");
        assert_eq!(loaded.width, 1680);
        assert_eq!(loaded.height, 1020);
        assert_eq!(loaded.x, Some(120));
        assert_eq!(loaded.y, Some(80));
        assert!(!loaded.maximized);

        // 極小値が保存されていても最小サイズへ安全にクランプされること
        fs::write(&tmp, r#"{"width":100,"height":50,"x":0,"y":0,"maximized":true}"#).unwrap();
        let clamped = load_state(&tmp).unwrap();
        assert_eq!(clamped.width, MIN_WIDTH);
        assert_eq!(clamped.height, MIN_HEIGHT);
        assert!(clamped.maximized);

        let _ = fs::remove_file(&tmp);
    }
}
