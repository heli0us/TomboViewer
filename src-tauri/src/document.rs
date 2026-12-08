use crate::tiff_engine::{CacheStats, RawPageMeta, TiffEngine};
use image::DynamicImage;
use parking_lot::Mutex;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tiff::encoder::colortype::{Gray8, RGB8, RGBA8};
use tiff::encoder::{Compression, DeflateLevel, Predictor, Rational, TiffEncoder};
use tiff::tags::ResolutionUnit;
use uuid::Uuid;

/// 編集ドキュメント内の1ページ（非破壊仮想参照）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageItem {
    pub id: String,
    pub source_id: u64,
    pub source_page_index: usize,
    pub source_file_name: String,
    /// 追加回転角度（0, 90, 180, 270）
    pub rotation: u16,
    pub width: u32,
    pub height: u32,
    pub color_type: String,
    pub compression: String,
    pub bits_per_sample: u16,
    pub samples_per_pixel: u16,
    pub x_dpi: Option<f64>,
    pub y_dpi: Option<f64>,
}

impl PageItem {
    pub fn from_meta(
        source_id: u64,
        source_page_index: usize,
        source_file_name: &str,
        meta: &RawPageMeta,
    ) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            source_id,
            source_page_index,
            source_file_name: source_file_name.to_string(),
            rotation: 0,
            width: meta.width,
            height: meta.height,
            color_type: meta.color_type.clone(),
            compression: meta.compression.clone(),
            bits_per_sample: meta.bits_per_sample,
            samples_per_pixel: meta.samples_per_pixel,
            x_dpi: meta.x_dpi,
            y_dpi: meta.y_dpi,
        }
    }
}

/// フロントエンドへ返すドキュメント状態スナップショット
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSnapshot {
    pub file_path: Option<String>,
    pub file_name: Option<String>,
    pub file_size: Option<u64>,
    pub pages: Vec<PageItem>,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
    pub open_elapsed_ms: u64,
    pub sibling_files: Vec<SiblingFile>,
}

/// 同一フォルダ内のTIFFファイル情報
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingFile {
    pub path: String,
    pub name: String,
    pub size: Option<u64>,
}

/// 遅延読み込み用フォルダ内TIFF一覧レスポンス
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingFilesResult {
    pub files: Vec<SiblingFile>,
    pub truncated: bool,
    pub total_found: usize,
}

/// 書き出し時の圧縮設定
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExportCompression {
    Deflate,
    Lzw,
    Packbits,
    Uncompressed,
}

impl Default for ExportCompression {
    fn default() -> Self {
        Self::Uncompressed
    }
}

impl ExportCompression {
    fn to_tiff_compression(self) -> Compression {
        match self {
            Self::Deflate => Compression::Deflate(DeflateLevel::Fast),
            Self::Lzw => Compression::Lzw,
            Self::Packbits => Compression::Packbits,
            Self::Uncompressed => Compression::Uncompressed,
        }
    }

    fn predictor(self) -> Predictor {
        match self {
            // Deflate のみ高圧縮のため水平予測を使用。LZW/PackBits/非圧縮は古いOffice/MODI等の互換性最優先で None
            Self::Deflate => Predictor::Horizontal,
            _ => Predictor::None,
        }
    }
}

/// 分割出力結果
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitResult {
    pub output_files: Vec<String>,
    pub total_pages_written: usize,
    pub elapsed_ms: u64,
}

/// 保存出力結果
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub path: String,
    pub file_size: u64,
    pub page_count: usize,
    pub elapsed_ms: u64,
    pub snapshot: DocumentSnapshot,
}

/// ドキュメント内部状態
struct InnerDoc {
    primary_path: Option<PathBuf>,
    primary_size: Option<u64>,
    pages: Vec<PageItem>,
    dirty: bool,
    undo_stack: Vec<Vec<PageItem>>,
    redo_stack: Vec<Vec<PageItem>>,
}

impl InnerDoc {
    fn new() -> Self {
        Self {
            primary_path: None,
            primary_size: None,
            pages: Vec::new(),
            dirty: false,
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
        }
    }

    fn push_undo(&mut self) {
        self.undo_stack.push(self.pages.clone());
        if self.undo_stack.len() > 100 {
            self.undo_stack.remove(0);
        }
        self.redo_stack.clear();
        self.dirty = true;
    }

    fn active_source_ids(&self) -> HashSet<u64> {
        let mut ids = HashSet::new();
        for p in &self.pages {
            ids.insert(p.source_id);
        }
        for state in &self.undo_stack {
            for p in state {
                ids.insert(p.source_id);
            }
        }
        for state in &self.redo_stack {
            for p in state {
                ids.insert(p.source_id);
            }
        }
        ids
    }

    fn snapshot(&self, elapsed_ms: u64) -> DocumentSnapshot {
        let file_path = self.primary_path.as_ref().map(|p| p.to_string_lossy().into_owned());
        let file_name = self
            .primary_path
            .as_ref()
            .and_then(|p| p.file_name())
            .map(|n| n.to_string_lossy().into_owned());

        // フォルダ内ファイル一覧はネットワークドライブ等で巨大フォルダを同期走査しないよう
        // ここでは空で返し、「フォルダ」タブを開いた時だけ非同期コマンドで遅延取得する
        DocumentSnapshot {
            file_path,
            file_name,
            file_size: self.primary_size,
            pages: self.pages.clone(),
            dirty: self.dirty,
            can_undo: !self.undo_stack.is_empty(),
            can_redo: !self.redo_stack.is_empty(),
            open_elapsed_ms: elapsed_ms,
            sibling_files: Vec::new(),
        }
    }
}

/// アプリ全体で共有される状態
pub struct AppState {
    pub engine: Arc<TiffEngine>,
    doc: Mutex<InnerDoc>,
    /// 起動引数やOS関連付け(macOS Opened / Windows D&D)から渡された未処理ファイルパス
    pending_open_paths: Mutex<Vec<String>>,
    /// フロントエンドがイベント受信準備完了したかどうか
    frontend_ready: AtomicBool,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            engine: Arc::new(TiffEngine::new()),
            doc: Mutex::new(InnerDoc::new()),
            pending_open_paths: Mutex::new(Vec::new()),
            frontend_ready: AtomicBool::new(false),
        }
    }

    /// 外部起動（ダブルクリック / ショートカットへのD&D / Dock D&D）のファイルパスをキューへ積む
    pub fn push_pending_open_paths(&self, paths: Vec<String>) {
        if paths.is_empty() {
            return;
        }
        let mut queue = self.pending_open_paths.lock();
        for p in paths {
            if !queue.contains(&p) {
                queue.push(p);
            }
        }
    }

    /// フロントエンド準備完了をマークし、溜まっている起動時ファイルパスを取り出す
    pub fn take_pending_open_paths(&self) -> Vec<String> {
        self.frontend_ready.store(true, Ordering::SeqCst);
        let mut queue = self.pending_open_paths.lock();
        std::mem::take(&mut *queue)
    }

    pub fn is_frontend_ready(&self) -> bool {
        self.frontend_ready.load(Ordering::SeqCst)
    }

    /// 1つ以上のTIFFファイルを新規ドキュメントとして開く（複数指定時は自動結合して開く）
    pub fn open_files(&self, paths: Vec<String>) -> Result<DocumentSnapshot, String> {
        if paths.is_empty() {
            return Err("ファイルが指定されていません".to_string());
        }
        let start = Instant::now();
        let mut new_pages = Vec::new();
        let mut primary_path = None;
        let mut primary_size = None;

        for (idx, p_str) in paths.iter().enumerate() {
            let path = PathBuf::from(p_str);
            let source = self.engine.register_source(&path)?;
            if idx == 0 {
                primary_path = Some(path);
                primary_size = Some(source.file_size);
            }
            for (page_idx, meta) in source.pages_meta.iter().enumerate() {
                new_pages.push(PageItem::from_meta(
                    source.id,
                    page_idx,
                    &source.file_name,
                    meta,
                ));
            }
        }

        let snapshot = {
            let mut doc = self.doc.lock();
            doc.primary_path = primary_path;
            doc.primary_size = primary_size;
            doc.pages = new_pages;
            doc.dirty = paths.len() > 1;
            doc.undo_stack.clear();
            doc.redo_stack.clear();

            let active = doc.active_source_ids();
            self.engine.retain_sources(&active);

            // 先頭2ページのみ軽量に先読み開始（ネットワーク帯域を圧迫せず1頁目表示を最優先）
            let prefetch_targets: Vec<(u64, usize)> = doc
                .pages
                .iter()
                .take(2)
                .map(|p| (p.source_id, p.source_page_index))
                .collect();
            self.engine.prefetch_pages(prefetch_targets);

            doc.snapshot(start.elapsed().as_millis() as u64)
        };

        Ok(snapshot)
    }

    /// 現在のドキュメントを閉じる
    pub fn close_document(&self) -> DocumentSnapshot {
        let mut doc = self.doc.lock();
        *doc = InnerDoc::new();
        self.engine.retain_sources(&HashSet::new());
        self.engine.invalidate_all_cache();
        doc.snapshot(0)
    }

    /// 現在のスナップショット取得
    pub fn get_snapshot(&self) -> DocumentSnapshot {
        self.doc.lock().snapshot(0)
    }

    /// 指定されたページIDの順番通りに PageItem のコピーを取得（ダイレクト印刷用）
    pub fn resolve_pages_in_order(&self, page_ids: &[String]) -> Vec<PageItem> {
        let doc = self.doc.lock();
        page_ids
            .iter()
            .filter_map(|id| doc.pages.iter().find(|p| &p.id == id).cloned())
            .collect()
    }

    /// 他のTIFFファイルを現在のドキュメントへ結合（insert_index が None なら末尾）
    pub fn merge_files(
        &self,
        paths: Vec<String>,
        insert_index: Option<usize>,
    ) -> Result<DocumentSnapshot, String> {
        if paths.is_empty() {
            return Err("結合するファイルが指定されていません".to_string());
        }
        let start = Instant::now();
        let mut added_pages = Vec::new();
        let mut first_path = None;
        let mut first_size = None;

        for (i, p_str) in paths.iter().enumerate() {
            let path = PathBuf::from(p_str);
            let source = self.engine.register_source(&path)?;
            if i == 0 {
                first_path = Some(path);
                first_size = Some(source.file_size);
            }
            for (page_idx, meta) in source.pages_meta.iter().enumerate() {
                added_pages.push(PageItem::from_meta(
                    source.id,
                    page_idx,
                    &source.file_name,
                    meta,
                ));
            }
        }

        let mut doc = self.doc.lock();
        if doc.pages.is_empty() && doc.primary_path.is_none() {
            doc.primary_path = first_path;
            doc.primary_size = first_size;
        }
        doc.push_undo();
        let pos = insert_index.unwrap_or(doc.pages.len()).min(doc.pages.len());
        doc.pages.splice(pos..pos, added_pages);

        Ok(doc.snapshot(start.elapsed().as_millis() as u64))
    }

    /// 指定ページ群をターゲット位置へ移動（並び替え）
    pub fn move_pages(
        &self,
        page_ids: Vec<String>,
        target_index: usize,
    ) -> Result<DocumentSnapshot, String> {
        if page_ids.is_empty() {
            return Ok(self.get_snapshot());
        }
        let id_set: HashSet<String> = page_ids.into_iter().collect();
        let mut doc = self.doc.lock();

        // 元の順番を保ったまま移動対象と残りを分離
        let mut moving = Vec::new();
        let mut remaining = Vec::with_capacity(doc.pages.len());
        let mut removed_before_target = 0usize;

        for (idx, page) in doc.pages.iter().enumerate() {
            if id_set.contains(&page.id) {
                if idx < target_index {
                    removed_before_target += 1;
                }
                moving.push(page.clone());
            } else {
                remaining.push(page.clone());
            }
        }

        if moving.is_empty() {
            return Ok(doc.snapshot(0));
        }

        let adjusted_target = target_index
            .saturating_sub(removed_before_target)
            .min(remaining.len());

        doc.push_undo();
        remaining.splice(adjusted_target..adjusted_target, moving);
        doc.pages = remaining;

        Ok(doc.snapshot(0))
    }

    /// ページ削除（単一・複数）
    pub fn delete_pages(&self, page_ids: Vec<String>) -> Result<DocumentSnapshot, String> {
        if page_ids.is_empty() {
            return Ok(self.get_snapshot());
        }
        let id_set: HashSet<String> = page_ids.into_iter().collect();
        let mut doc = self.doc.lock();
        let before = doc.pages.len();
        if !doc.pages.iter().any(|p| id_set.contains(&p.id)) {
            return Ok(doc.snapshot(0));
        }
        doc.push_undo();
        doc.pages.retain(|p| !id_set.contains(&p.id));
        if doc.pages.len() == before {
            doc.undo_stack.pop();
        }
        Ok(doc.snapshot(0))
    }

    /// ページ複製（選択ページの直後に複製を挿入）
    pub fn duplicate_pages(&self, page_ids: Vec<String>) -> Result<DocumentSnapshot, String> {
        if page_ids.is_empty() {
            return Ok(self.get_snapshot());
        }
        let id_set: HashSet<String> = page_ids.into_iter().collect();
        let mut doc = self.doc.lock();
        if !doc.pages.iter().any(|p| id_set.contains(&p.id)) {
            return Ok(doc.snapshot(0));
        }
        doc.push_undo();
        let mut next_pages = Vec::with_capacity(doc.pages.len() + id_set.len());
        for p in &doc.pages {
            next_pages.push(p.clone());
            if id_set.contains(&p.id) {
                let mut copy = p.clone();
                copy.id = Uuid::new_v4().to_string();
                next_pages.push(copy);
            }
        }
        doc.pages = next_pages;
        Ok(doc.snapshot(0))
    }

    /// ページ回転（delta_deg: 90, -90, 180 など）
    pub fn rotate_pages(&self, page_ids: Vec<String>, delta_deg: i32) -> Result<DocumentSnapshot, String> {
        if page_ids.is_empty() {
            return Ok(self.get_snapshot());
        }
        let id_set: HashSet<String> = page_ids.into_iter().collect();
        let mut doc = self.doc.lock();
        if !doc.pages.iter().any(|p| id_set.contains(&p.id)) {
            return Ok(doc.snapshot(0));
        }
        doc.push_undo();
        for p in &mut doc.pages {
            if id_set.contains(&p.id) {
                let next = (p.rotation as i32 + delta_deg).rem_euclid(360) as u16;
                p.rotation = (next / 90) * 90;
            }
        }
        Ok(doc.snapshot(0))
    }

    /// 全ページ順序を反転（逆順スキャン文書の修正に便利）
    pub fn reverse_pages(&self) -> Result<DocumentSnapshot, String> {
        let mut doc = self.doc.lock();
        if doc.pages.len() <= 1 {
            return Ok(doc.snapshot(0));
        }
        doc.push_undo();
        doc.pages.reverse();
        Ok(doc.snapshot(0))
    }

    /// Undo
    pub fn undo(&self) -> DocumentSnapshot {
        let mut doc = self.doc.lock();
        if let Some(prev) = doc.undo_stack.pop() {
            let current = std::mem::replace(&mut doc.pages, prev);
            doc.redo_stack.push(current);
            doc.dirty = true;
        }
        doc.snapshot(0)
    }

    /// Redo
    pub fn redo(&self) -> DocumentSnapshot {
        let mut doc = self.doc.lock();
        if let Some(next) = doc.redo_stack.pop() {
            let current = std::mem::replace(&mut doc.pages, next);
            doc.undo_stack.push(current);
            doc.dirty = true;
        }
        doc.snapshot(0)
    }

    /// 現在ページ前後を並列先読み
    pub fn prefetch_around(&self, center_index: usize, radius: usize) {
        let doc = self.doc.lock();
        if doc.pages.is_empty() {
            return;
        }
        let len = doc.pages.len();
        let center = center_index.min(len - 1);
        let mut targets = Vec::new();
        targets.push((doc.pages[center].source_id, doc.pages[center].source_page_index));
        for offset in 1..=radius {
            if center + offset < len {
                let p = &doc.pages[center + offset];
                targets.push((p.source_id, p.source_page_index));
            }
            if center >= offset {
                let p = &doc.pages[center - offset];
                targets.push((p.source_id, p.source_page_index));
            }
        }
        drop(doc);
        self.engine.prefetch_pages(targets);
    }

    /// キャッシュ統計
    pub fn cache_stats(&self) -> CacheStats {
        self.engine.stats()
    }

    /// ドキュメントを上書きまたは別名保存（アトミック書き出しで安全）
    pub fn save_document(
        &self,
        dest_path: Option<String>,
        compression: ExportCompression,
    ) -> Result<SaveResult, String> {
        let start = Instant::now();
        let (target_path, pages_snapshot) = {
            let doc = self.doc.lock();
            if doc.pages.is_empty() {
                return Err("保存するページがありません".to_string());
            }
            let path = match dest_path {
                Some(p) => PathBuf::from(p),
                None => doc
                    .primary_path
                    .clone()
                    .ok_or_else(|| "保存先パスが指定されていません".to_string())?,
            };
            (path, doc.pages.clone())
        };

        let file_size = write_pages_atomic(&self.engine, &pages_snapshot, &target_path, compression)?;

        // 保存したばかりのファイルを新しいクリーンなソースとして再登録
        let new_source = self.engine.register_source(&target_path)?;
        let new_pages: Vec<PageItem> = new_source
            .pages_meta
            .iter()
            .enumerate()
            .map(|(i, meta)| PageItem::from_meta(new_source.id, i, &new_source.file_name, meta))
            .collect();

        let snapshot = {
            let mut doc = self.doc.lock();
            doc.primary_path = Some(target_path.clone());
            doc.primary_size = Some(file_size);
            doc.pages = new_pages;
            doc.dirty = false;
            doc.undo_stack.clear();
            doc.redo_stack.clear();

            let active = doc.active_source_ids();
            self.engine.retain_sources(&active);
            self.engine.invalidate_all_cache();

            let prefetch_targets: Vec<(u64, usize)> = doc
                .pages
                .iter()
                .take(4)
                .map(|p| (p.source_id, p.source_page_index))
                .collect();
            self.engine.prefetch_pages(prefetch_targets);

            doc.snapshot(0)
        };

        Ok(SaveResult {
            path: target_path.to_string_lossy().into_owned(),
            file_size,
            page_count: pages_snapshot.len(),
            elapsed_ms: start.elapsed().as_millis() as u64,
            snapshot,
        })
    }

    /// 選択ページのみを抽出して新規マルチページTIFFとして保存
    pub fn export_selected_pages(
        &self,
        page_ids: Vec<String>,
        dest_path: String,
        compression: ExportCompression,
    ) -> Result<SplitResult, String> {
        let start = Instant::now();
        let id_set: HashSet<String> = page_ids.into_iter().collect();
        let selected: Vec<PageItem> = {
            let doc = self.doc.lock();
            doc.pages
                .iter()
                .filter(|p| id_set.contains(&p.id))
                .cloned()
                .collect()
        };
        if selected.is_empty() {
            return Err("抽出するページが選択されていません".to_string());
        }
        let target = PathBuf::from(&dest_path);
        write_pages_atomic(&self.engine, &selected, &target, compression)?;

        Ok(SplitResult {
            output_files: vec![dest_path],
            total_pages_written: selected.len(),
            elapsed_ms: start.elapsed().as_millis() as u64,
        })
    }

    /// 指定ページ位置（0始まり: split_index より前がPart1、以降がPart2）で2分割保存
    pub fn split_at_index(
        &self,
        split_index: usize,
        output_dir: String,
        base_name: String,
        compression: ExportCompression,
    ) -> Result<SplitResult, String> {
        let start = Instant::now();
        let pages = self.doc.lock().pages.clone();
        if split_index == 0 || split_index >= pages.len() {
            return Err(format!(
                "分割位置が範囲外です（1〜{}の間を指定してください）",
                pages.len().saturating_sub(1)
            ));
        }

        let dir = PathBuf::from(&output_dir);
        fs::create_dir_all(&dir).map_err(|e| format!("出力フォルダの作成に失敗: {e}"))?;

        let (part1, part2) = pages.split_at(split_index);
        let stem = sanitize_stem(&base_name);
        let path1 = dir.join(format!("{stem}_part1_p1-{split_index}.tif"));
        let path2 = dir.join(format!("{stem}_part2_p{}-{}.tif", split_index + 1, pages.len()));

        write_pages_atomic(&self.engine, part1, &path1, compression)?;
        write_pages_atomic(&self.engine, part2, &path2, compression)?;

        Ok(SplitResult {
            output_files: vec![
                path1.to_string_lossy().into_owned(),
                path2.to_string_lossy().into_owned(),
            ],
            total_pages_written: pages.len(),
            elapsed_ms: start.elapsed().as_millis() as u64,
        })
    }

    /// Nページごとに連番TIFFへ一括分割出力（N=1なら全ページ個別TIFF化）
    pub fn split_every_n(
        &self,
        pages_per_file: usize,
        output_dir: String,
        base_name: String,
        compression: ExportCompression,
    ) -> Result<SplitResult, String> {
        let start = Instant::now();
        if pages_per_file == 0 {
            return Err("1ファイルあたりのページ数は1以上を指定してください".to_string());
        }
        let pages = self.doc.lock().pages.clone();
        if pages.is_empty() {
            return Err("分割するページがありません".to_string());
        }

        let dir = PathBuf::from(&output_dir);
        fs::create_dir_all(&dir).map_err(|e| format!("出力フォルダの作成に失敗: {e}"))?;

        let stem = sanitize_stem(&base_name);
        let chunks: Vec<&[PageItem]> = pages.chunks(pages_per_file).collect();
        let pad = chunks.len().to_string().len().max(3);
        let mut output_files = Vec::with_capacity(chunks.len());

        for (i, chunk) in chunks.iter().enumerate() {
            let file_name = if pages_per_file == 1 {
                format!("{stem}_page_{:0width$}.tif", i + 1, width = pad)
            } else {
                let start_p = i * pages_per_file + 1;
                let end_p = start_p + chunk.len() - 1;
                format!("{stem}_part{:0width$}_p{start_p}-{end_p}.tif", i + 1, width = pad)
            };
            let out_path = dir.join(file_name);
            write_pages_atomic(&self.engine, chunk, &out_path, compression)?;
            output_files.push(out_path.to_string_lossy().into_owned());
        }

        Ok(SplitResult {
            output_files,
            total_pages_written: pages.len(),
            elapsed_ms: start.elapsed().as_millis() as u64,
        })
    }
}

/// 一時ファイルへ書き出してからアトミックに目的パスへ差し替える安全なマルチページTIFFライター
fn write_pages_atomic(
    engine: &TiffEngine,
    pages: &[PageItem],
    dest_path: &Path,
    compression: ExportCompression,
) -> Result<u64, String> {
    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("保存先ディレクトリの作成に失敗: {e}"))?;
        }
    }

    let tmp_name = format!(".tomboviewer_tmp_{}.tif", Uuid::new_v4());
    let tmp_path = dest_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(tmp_name);

    let write_res = (|| -> Result<(), String> {
        let file = File::create(&tmp_path)
            .map_err(|e| format!("一時ファイルの作成に失敗しました: {e}"))?;
        let mut writer = BufWriter::with_capacity(1024 * 1024, file);

        let mut encoder = TiffEncoder::new(&mut writer)
            .map_err(|e| format!("TIFFエンコーダーの初期化に失敗: {e}"))?
            .with_compression(compression.to_tiff_compression())
            .with_predictor(compression.predictor());

        // メモリ使用量を抑えつつマルチコア高速化するため、8ページ単位のバッチで並列デコード＋回転
        for batch in pages.chunks(8) {
            let decoded_batch: Vec<Result<(DynamicImage, &PageItem), String>> = batch
                .par_iter()
                .map(|page| {
                    let img = engine.decode_page_with_rotation(
                        page.source_id,
                        page.source_page_index,
                        page.rotation,
                    )?;
                    Ok((img, page))
                })
                .collect();

            for item in decoded_batch {
                let (img, page) = item?;
                write_single_page(&mut encoder, &img, page)?;
            }
        }

        drop(encoder);
        writer
            .flush()
            .map_err(|e| format!("ファイルのフラッシュに失敗しました: {e}"))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    // アトミックリネーム（Windowsで既存ファイル上書き時に rename が失敗するケースも安全に対処）
    if let Err(e) = fs::rename(&tmp_path, dest_path) {
        if dest_path.exists() {
            let _ = fs::remove_file(dest_path);
            if let Err(e2) = fs::rename(&tmp_path, dest_path) {
                let _ = fs::remove_file(&tmp_path);
                return Err(format!("ファイルの置換に失敗しました: {e2}"));
            }
        } else {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("ファイルの保存に失敗しました: {e}"));
        }
    }

    let size = fs::metadata(dest_path).map(|m| m.len()).unwrap_or(0);
    Ok(size)
}

/// 1ページを解像度メタデータ付きでTIFFエンコーダーへ書き込む
fn write_single_page<W: std::io::Write + std::io::Seek>(
    encoder: &mut TiffEncoder<W>,
    img: &DynamicImage,
    page: &PageItem,
) -> Result<(), String> {
    let swapped = page.rotation % 180 == 90;
    let (x_dpi, y_dpi) = if swapped {
        (page.y_dpi, page.x_dpi)
    } else {
        (page.x_dpi, page.y_dpi)
    };

    let apply_dpi = |x: Option<f64>, y: Option<f64>| -> Option<(Rational, Rational)> {
        let xd = x.or(y)?;
        let yd = y.or(x)?;
        let xr = Rational {
            n: (xd * 100.0).round().max(1.0) as u32,
            d: 100,
        };
        let yr = Rational {
            n: (yd * 100.0).round().max(1.0) as u32,
            d: 100,
        };
        Some((xr, yr))
    };

    let dpi_pair = apply_dpi(x_dpi, y_dpi);

    match img {
        DynamicImage::ImageLuma8(gray) => {
            let mut ie = encoder
                .new_image::<Gray8>(gray.width(), gray.height())
                .map_err(|e| format!("Gray8ページの書き出し開始に失敗: {e}"))?;
            if let Some((xr, yr)) = dpi_pair {
                ie.resolution_unit(ResolutionUnit::Inch);
                ie.x_resolution(xr);
                ie.y_resolution(yr);
            }
            ie.write_data(gray.as_raw())
                .map_err(|e| format!("Gray8ページデータの書き出しに失敗: {e}"))?;
        }
        DynamicImage::ImageRgb8(rgb) => {
            let mut ie = encoder
                .new_image::<RGB8>(rgb.width(), rgb.height())
                .map_err(|e| format!("RGB8ページの書き出し開始に失敗: {e}"))?;
            if let Some((xr, yr)) = dpi_pair {
                ie.resolution_unit(ResolutionUnit::Inch);
                ie.x_resolution(xr);
                ie.y_resolution(yr);
            }
            ie.write_data(rgb.as_raw())
                .map_err(|e| format!("RGB8ページデータの書き出しに失敗: {e}"))?;
        }
        DynamicImage::ImageRgba8(rgba) => {
            let mut ie = encoder
                .new_image::<RGBA8>(rgba.width(), rgba.height())
                .map_err(|e| format!("RGBA8ページの書き出し開始に失敗: {e}"))?;
            if let Some((xr, yr)) = dpi_pair {
                ie.resolution_unit(ResolutionUnit::Inch);
                ie.x_resolution(xr);
                ie.y_resolution(yr);
            }
            ie.write_data(rgba.as_raw())
                .map_err(|e| format!("RGBA8ページデータの書き出しに失敗: {e}"))?;
        }
        other => {
            let rgb = other.to_rgb8();
            let mut ie = encoder
                .new_image::<RGB8>(rgb.width(), rgb.height())
                .map_err(|e| format!("RGB8変換ページの書き出し開始に失敗: {e}"))?;
            if let Some((xr, yr)) = dpi_pair {
                ie.resolution_unit(ResolutionUnit::Inch);
                ie.x_resolution(xr);
                ie.y_resolution(yr);
            }
            ie.write_data(rgb.as_raw())
                .map_err(|e| format!("RGB8変換ページデータの書き出しに失敗: {e}"))?;
        }
    }
    Ok(())
}

/// 同一フォルダ内のTIFFファイル一覧を非同期遅延ロード用に高速取得
/// ネットワークドライブ上の大量ファイルでも詰まらないよう、ファイルごとの metadata() 往復を避け上限を設ける
pub fn list_sibling_tiffs_fast(current_path: &Path, limit: usize) -> SiblingFilesResult {
    let Some(parent) = current_path.parent() else {
        return SiblingFilesResult {
            files: Vec::new(),
            truncated: false,
            total_found: 0,
        };
    };
    let Ok(entries) = fs::read_dir(parent) else {
        return SiblingFilesResult {
            files: Vec::new(),
            truncated: false,
            total_found: 0,
        };
    };

    let mut files: Vec<SiblingFile> = Vec::new();
    let mut total_found = 0usize;
    let mut truncated = false;

    for entry in entries.flatten() {
        let name_os = entry.file_name();
        let name = name_os.to_string_lossy();
        if name.starts_with('.') {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        if !(lower.ends_with(".tif") || lower.ends_with(".tiff")) {
            continue;
        }
        total_found += 1;
        if files.len() >= limit {
            truncated = true;
            // 件数が非常に多い場合は全件カウントし切らず早期打ち切りして高速復帰
            if total_found >= limit + 500 {
                break;
            }
            continue;
        }
        let path = entry.path();
        files.push(SiblingFile {
            path: path.to_string_lossy().into_owned(),
            name: name.into_owned(),
            size: None,
        });
    }

    files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    SiblingFilesResult {
        files,
        truncated,
        total_found,
    }
}

fn sanitize_stem(name: &str) -> String {
    let trimmed = name
        .trim()
        .trim_end_matches(".tiff")
        .trim_end_matches(".tif")
        .trim_end_matches(".TIFF")
        .trim_end_matches(".TIF");
    let cleaned: String = trimmed
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    if cleaned.is_empty() {
        "document".to_string()
    } else {
        cleaned
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sample_gen::generate_sample_multipage_tiff;

    #[test]
    fn test_full_multipage_edit_merge_split_workflow() {
        let tmp_dir = std::env::temp_dir().join(format!("tomboviewer_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp_dir).unwrap();

        let sample_a = tmp_dir.join("doc_a.tif");
        let sample_b = tmp_dir.join("doc_b.tif");
        generate_sample_multipage_tiff(&sample_a, 6).unwrap();
        generate_sample_multipage_tiff(&sample_b, 4).unwrap();

        let state = AppState::new();

        // 1. オープン検証
        let snap = state
            .open_files(vec![sample_a.to_string_lossy().into_owned()])
            .unwrap();
        assert_eq!(snap.pages.len(), 6);
        assert!(!snap.dirty);

        // 2. フルデコード＆キャッシュヒット検証
        let p0 = &snap.pages[0];
        let r1 = state
            .engine
            .get_full_page(p0.source_id, p0.source_page_index)
            .unwrap();
        assert!(!r1.cache_hit);
        assert!(!r1.bytes.is_empty());
        let r2 = state
            .engine
            .get_full_page(p0.source_id, p0.source_page_index)
            .unwrap();
        assert!(r2.cache_hit);

        // 3. ページ並び替え（末尾ページを先頭へ）
        let last_id = snap.pages[5].id.clone();
        let snap = state.move_pages(vec![last_id.clone()], 0).unwrap();
        assert_eq!(snap.pages[0].id, last_id);
        assert!(snap.dirty);
        assert!(snap.can_undo);

        // 4. 回転＆削除＆Undo/Redo
        let snap = state.rotate_pages(vec![last_id.clone()], 90).unwrap();
        assert_eq!(snap.pages[0].rotation, 90);
        let del_id = snap.pages[1].id.clone();
        let snap = state.delete_pages(vec![del_id]).unwrap();
        assert_eq!(snap.pages.len(), 5);

        let snap = state.undo();
        assert_eq!(snap.pages.len(), 6);
        let snap = state.redo();
        assert_eq!(snap.pages.len(), 5);

        // 5. 別TIFF結合（4ページ追加 -> 計9ページ）
        let snap = state
            .merge_files(vec![sample_b.to_string_lossy().into_owned()], None)
            .unwrap();
        assert_eq!(snap.pages.len(), 9);

        // 6. 指定位置で2分割保存（4ページ目までと5ページ目以降）
        let split_dir = tmp_dir.join("split2");
        let split_res = state
            .split_at_index(
                4,
                split_dir.to_string_lossy().into_owned(),
                "merged".to_string(),
                ExportCompression::Deflate,
            )
            .unwrap();
        assert_eq!(split_res.output_files.len(), 2);
        assert_eq!(split_res.total_pages_written, 9);

        // 分割ファイルの中身を実際に開いてページ数確認
        let verify_state = AppState::new();
        let p1_snap = verify_state
            .open_files(vec![split_res.output_files[0].clone()])
            .unwrap();
        assert_eq!(p1_snap.pages.len(), 4);
        let p2_snap = verify_state
            .open_files(vec![split_res.output_files[1].clone()])
            .unwrap();
        assert_eq!(p2_snap.pages.len(), 5);

        // 7. 3ページごと一括分割（9ページ -> 3ファイル）
        let split_n_dir = tmp_dir.join("split_n");
        let split_n_res = state
            .split_every_n(
                3,
                split_n_dir.to_string_lossy().into_owned(),
                "chunk".to_string(),
                ExportCompression::Lzw,
            )
            .unwrap();
        assert_eq!(split_n_res.output_files.len(), 3);

        // 8. 上書き保存＆回転後の寸法が反映されていることを確認
        let orig_w = snap.pages[0].width;
        let orig_h = snap.pages[0].height;
        let save_res = state
            .save_document(None, ExportCompression::Deflate)
            .unwrap();
        assert_eq!(save_res.page_count, 9);
        assert!(!save_res.snapshot.dirty);
        assert_eq!(save_res.snapshot.pages[0].width, orig_h);
        assert_eq!(save_res.snapshot.pages[0].height, orig_w);

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
