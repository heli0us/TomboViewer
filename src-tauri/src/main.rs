// Windows リリースビルドでコンソールウィンドウを表示しない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tombo_viewer_lib::run()
}
