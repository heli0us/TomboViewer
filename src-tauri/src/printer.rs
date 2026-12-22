use crate::document::PageItem;
use crate::tiff_engine::TiffEngine;
use image::codecs::jpeg::JpegEncoder;
use image::DynamicImage;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::Path;
use std::process::Command;
use uuid::Uuid;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

/// OS に登録されているプリンタ情報
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterInfo {
    pub name: String,
    pub is_default: bool,
    pub status: String,
}

fn default_alignment() -> String {
    "center".to_string()
}

/// ダイレクト印刷の実行オプション
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectPrintRequest {
    pub printer_name: String,
    pub page_ids: Vec<String>,
    /// "A4" | "A3" | "B5" | "Letter"
    pub paper_size: String,
    /// "auto" | "portrait" | "landscape"
    pub orientation: String,
    /// "normal" | "narrow" | "none"
    pub margin: String,
    /// "center" | "top_left"
    #[serde(default = "default_alignment")]
    pub alignment: String,
    pub copies: u32,
    /// "none" | "long_edge" | "short_edge"
    pub duplex: String,
    pub job_title: Option<String>,
}

/// ダイレクト印刷の結果
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectPrintResult {
    pub printer_name: String,
    pub pages_sent: usize,
    pub copies: u32,
}

/// OS にインストールされているプリンタ一覧とデフォルトプリンタを取得
pub fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    #[cfg(target_os = "windows")]
    {
        list_printers_windows()
    }

    #[cfg(not(target_os = "windows"))]
    {
        list_printers_cups()
    }
}

/// macOS / Linux (CUPS): `LC_ALL=C lpstat` で言語非依存に取得
#[cfg(not(target_os = "windows"))]
fn list_printers_cups() -> Result<Vec<PrinterInfo>, String> {
    let default_name = Command::new("lpstat")
        .env("LC_ALL", "C")
        .arg("-d")
        .output()
        .ok()
        .and_then(|out| {
            let s = String::from_utf8_lossy(&out.stdout);
            s.lines().find_map(|line| {
                line.split_once(':')
                    .map(|(_, rhs)| rhs.trim().to_string())
                    .filter(|v| !v.is_empty())
            })
        });

    let output = Command::new("lpstat")
        .env("LC_ALL", "C")
        .arg("-p")
        .output()
        .map_err(|e| format!("lpstat コマンドの実行に失敗しました: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut printers = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("printer ") {
            let mut parts = rest.split_whitespace();
            if let Some(name) = parts.next() {
                let lower = rest.to_ascii_lowercase();
                let status = if lower.contains("idle") {
                    "待機中"
                } else if lower.contains("printing") {
                    "印刷中"
                } else if lower.contains("disabled") {
                    "停止中"
                } else {
                    "利用可能"
                };
                printers.push(PrinterInfo {
                    is_default: default_name.as_deref() == Some(name),
                    name: name.to_string(),
                    status: status.to_string(),
                });
            }
        }
    }

    // デフォルトプリンタを先頭に並べる
    printers.sort_by(|a, b| b.is_default.cmp(&a.is_default).then(a.name.cmp(&b.name)));
    Ok(printers)
}

/// Windows: PowerShell + .NET PrinterSettings で日本語プリンタ名も含め安全に取得
#[cfg(target_os = "windows")]
fn list_printers_windows() -> Result<Vec<PrinterInfo>, String> {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$def = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName
$list = @()
foreach ($p in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {
    $list += [PSCustomObject]@{
        name = [string]$p
        isDefault = ($p -eq $def)
        status = '利用可能'
    }
}
if ($list.Count -eq 0) { '[]' } else { $list | ConvertTo-Json -Compress }
"#;

    let output = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ])
        .output()
        .map_err(|e| format!("Windows プリンタ一覧の取得に失敗しました: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("プリンタ一覧取得エラー: {}", stderr.trim()));
    }

    let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if raw.is_empty() || raw == "[]" {
        return Ok(Vec::new());
    }

    // PowerShell 5.1 では `-AsArray` 非対応のため、単体オブジェクト / 配列の両方をパース
    let mut printers: Vec<PrinterInfo> = if raw.starts_with('[') {
        serde_json::from_str(&raw).map_err(|e| format!("プリンタJSON解析失敗: {e}"))?
    } else if raw.starts_with('{') {
        let single: PrinterInfo =
            serde_json::from_str(&raw).map_err(|e| format!("プリンタJSON解析失敗: {e}"))?;
        vec![single]
    } else {
        Vec::new()
    };

    printers.sort_by(|a, b| b.is_default.cmp(&a.is_default).then(a.name.cmp(&b.name)));
    Ok(printers)
}

/// ダイレクト印刷のエントリーポイント（OSごとに最適なネイティブスプーラーへ1ジョブ送信）
pub fn print_pages_direct(
    engine: &TiffEngine,
    pages: &[PageItem],
    req: &DirectPrintRequest,
) -> Result<DirectPrintResult, String> {
    if pages.is_empty() {
        return Err("印刷対象のページがありません".to_string());
    }
    if req.printer_name.trim().is_empty() {
        return Err("送信先のプリンタを選択してください".to_string());
    }
    let copies = req.copies.clamp(1, 99);

    #[cfg(target_os = "windows")]
    {
        print_direct_windows(engine, pages, req, copies)?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        print_direct_cups(engine, pages, req, copies)?;
    }

    Ok(DirectPrintResult {
        printer_name: req.printer_name.clone(),
        pages_sent: pages.len(),
        copies,
    })
}

/// ページ画像を印刷用 JPEG バイト列＋ピクセル寸法へ高速変換
struct PreparedPrintImage {
    jpeg_bytes: Vec<u8>,
    width: u32,
    height: u32,
    is_gray: bool,
}

fn prepare_page_jpeg(engine: &TiffEngine, page: &PageItem) -> Result<PreparedPrintImage, String> {
    // 回転なし＆OJPEG の場合は生 JPEG ストリームをゼロ再エンコードで直接流用
    if page.rotation % 360 == 0 {
        if let Some(source) = engine.get_source(page.source_id) {
            if let Some(Ok(raw_jpeg)) = source.try_extract_ojpeg_stream(page.source_page_index) {
                return Ok(PreparedPrintImage {
                    jpeg_bytes: raw_jpeg,
                    width: page.width,
                    height: page.height,
                    is_gray: page.samples_per_pixel == 1,
                });
            }
        }
    }

    let img = engine.decode_page_with_rotation(
        page.source_id,
        page.source_page_index,
        page.rotation,
    )?;
    let (w, h) = (img.width(), img.height());
    let mut jpeg_bytes = Vec::with_capacity(128 * 1024);
    let is_gray = matches!(img, DynamicImage::ImageLuma8(_));
    match img {
        DynamicImage::ImageLuma8(g) => {
            let mut enc = JpegEncoder::new_with_quality(&mut jpeg_bytes, 92);
            enc.encode(g.as_raw(), w, h, image::ExtendedColorType::L8)
                .map_err(|e| format!("印刷用JPEG変換失敗: {e}"))?;
        }
        other => {
            let rgb = other.to_rgb8();
            let mut enc = JpegEncoder::new_with_quality(&mut jpeg_bytes, 92);
            enc.encode(rgb.as_raw(), w, h, image::ExtendedColorType::Rgb8)
                .map_err(|e| format!("印刷用JPEG変換失敗: {e}"))?;
        }
    }

    Ok(PreparedPrintImage {
        jpeg_bytes,
        width: w,
        height: h,
        is_gray,
    })
}

/// 用紙サイズを PDF ポイント (1/72 inch) で返す（縦置き基準）
fn paper_size_pt(paper: &str) -> (f64, f64) {
    match paper {
        "A3" => (841.89, 1190.55),
        "B5" => (515.91, 728.50),
        "Letter" => (612.0, 792.0),
        _ => (595.28, 841.89), // A4
    }
}

fn margin_pt(margin: &str) -> f64 {
    match margin {
        "none" => 0.0,
        "narrow" => 11.34, // 約 4mm
        _ => 28.35,        // 約 10mm
    }
}

/// 複数ページ画像を 1 本の標準マルチページ PDF (PDF 1.4 / DCTDecode) へ高速生成
pub fn build_multipage_pdf(
    engine: &TiffEngine,
    pages: &[PageItem],
    paper_size: &str,
    orientation: &str,
    margin: &str,
    alignment: &str,
    dest_path: &Path,
) -> Result<(), String> {
    let prepared: Vec<Result<PreparedPrintImage, String>> = pages
        .par_iter()
        .map(|p| prepare_page_jpeg(engine, p))
        .collect();
    let mut images = Vec::with_capacity(prepared.len());
    for item in prepared {
        images.push(item?);
    }

    write_jpegs_to_pdf(&images, paper_size, orientation, margin, alignment, dest_path)
}

fn write_jpegs_to_pdf(
    images: &[PreparedPrintImage],
    paper_size: &str,
    orientation: &str,
    margin: &str,
    alignment: &str,
    dest_path: &Path,
) -> Result<(), String> {
    let file = File::create(dest_path)
        .map_err(|e| format!("一時PDFファイルの作成に失敗: {e}"))?;
    let mut out = BufWriter::with_capacity(512 * 1024, file);

    // オブジェクト番号割り当て:
    // 1: Catalog, 2: Pages
    // 各ページ i (0..N):
    //   page_obj = 3 + i * 3
    //   img_obj  = 4 + i * 3
    //   cnt_obj  = 5 + i * 3
    let n = images.len();
    let total_objs = 2 + n * 3;
    let mut offsets: Vec<usize> = vec![0; total_objs + 1];
    let mut pos: usize = 0;

    fn write_bytes<W: Write>(out: &mut W, pos: &mut usize, data: &[u8]) -> Result<(), String> {
        out.write_all(data)
            .map_err(|e| format!("PDF書き込み失敗: {e}"))?;
        *pos += data.len();
        Ok(())
    }

    write_bytes(&mut out, &mut pos, b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")?;

    // 1: Catalog
    offsets[1] = pos;
    write_bytes(
        &mut out,
        &mut pos,
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    )?;

    // 2: Pages
    offsets[2] = pos;
    let kids: Vec<String> = (0..n).map(|i| format!("{} 0 R", 3 + i * 3)).collect();
    let pages_dict = format!(
        "2 0 obj\n<< /Type /Pages /Count {n} /Kids [{}] >>\nendobj\n",
        kids.join(" ")
    );
    write_bytes(&mut out, &mut pos, pages_dict.as_bytes())?;

    let (base_w, base_h) = paper_size_pt(paper_size);
    let m_pt = margin_pt(margin);

    for (i, img) in images.iter().enumerate() {
        let page_obj = 3 + i * 3;
        let img_obj = 4 + i * 3;
        let cnt_obj = 5 + i * 3;

        let is_landscape = match orientation {
            "landscape" => true,
            "portrait" => false,
            _ => img.width > img.height,
        };
        let (pw, ph) = if is_landscape {
            (base_h, base_w)
        } else {
            (base_w, base_h)
        };

        let avail_w = (pw - m_pt * 2.0).max(10.0);
        let avail_h = (ph - m_pt * 2.0).max(10.0);
        let scale = (avail_w / img.width.max(1) as f64).min(avail_h / img.height.max(1) as f64);
        let draw_w = img.width as f64 * scale;
        let draw_h = img.height as f64 * scale;
        // PDF 座標系は左下原点のため、左上寄せ時は上端から余白分下げた位置を算出
        let (dx, dy) = if alignment == "top_left" {
            (m_pt, (ph - m_pt - draw_h).max(0.0))
        } else {
            ((pw - draw_w) / 2.0, (ph - draw_h) / 2.0)
        };

        // Page object
        offsets[page_obj] = pos;
        let page_str = format!(
            "{page_obj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pw:.2} {ph:.2}] /Resources << /XObject << /Im0 {img_obj} 0 R >> >> /Contents {cnt_obj} 0 R >>\nendobj\n"
        );
        write_bytes(&mut out, &mut pos, page_str.as_bytes())?;

        // Image XObject (DCTDecode = JPEG そのまま埋め込み)
        offsets[img_obj] = pos;
        let cs = if img.is_gray { "/DeviceGray" } else { "/DeviceRGB" };
        let img_hdr = format!(
            "{img_obj} 0 obj\n<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace {cs} /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
            img.width,
            img.height,
            img.jpeg_bytes.len()
        );
        write_bytes(&mut out, &mut pos, img_hdr.as_bytes())?;
        write_bytes(&mut out, &mut pos, &img.jpeg_bytes)?;
        write_bytes(&mut out, &mut pos, b"\nendstream\nendobj\n")?;

        // Content stream
        let content = format!("q\n{draw_w:.2} 0 0 {draw_h:.2} {dx:.2} {dy:.2} cm\n/Im0 Do\nQ\n");
        offsets[cnt_obj] = pos;
        let cnt_str = format!(
            "{cnt_obj} 0 obj\n<< /Length {} >>\nstream\n{content}endstream\nendobj\n",
            content.len()
        );
        write_bytes(&mut out, &mut pos, cnt_str.as_bytes())?;
    }

    // XRef table
    let xref_pos = pos;
    let xref_hdr = format!("xref\n0 {}\n0000000000 65535 f \n", total_objs + 1);
    write_bytes(&mut out, &mut pos, xref_hdr.as_bytes())?;
    for off in offsets.iter().skip(1) {
        let entry = format!("{:010} 00000 n \n", off);
        write_bytes(&mut out, &mut pos, entry.as_bytes())?;
    }

    let trailer = format!(
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n",
        total_objs + 1
    );
    write_bytes(&mut out, &mut pos, trailer.as_bytes())?;
    out.flush()
        .map_err(|e| format!("PDFフラッシュ失敗: {e}"))?;
    Ok(())
}

/// macOS / Linux (CUPS): マルチページPDFを生成して `lp` で直接プリンタスプーラーへ送信
#[cfg(not(target_os = "windows"))]
fn print_direct_cups(
    engine: &TiffEngine,
    pages: &[PageItem],
    req: &DirectPrintRequest,
    copies: u32,
) -> Result<(), String> {
    let tmp_pdf = std::env::temp_dir().join(format!("tomboviewer_print_{}.pdf", Uuid::new_v4()));
    build_multipage_pdf(
        engine,
        pages,
        &req.paper_size,
        &req.orientation,
        &req.margin,
        &req.alignment,
        &tmp_pdf,
    )?;

    let mut cmd = Command::new("lp");
    cmd.arg("-d").arg(&req.printer_name);
    cmd.arg("-n").arg(copies.to_string());
    if let Some(title) = &req.job_title {
        if !title.trim().is_empty() {
            cmd.arg("-t").arg(title);
        }
    }

    let media = match req.paper_size.as_str() {
        "A3" => "A3",
        "B5" => "B5",
        "Letter" => "Letter",
        _ => "A4",
    };
    cmd.arg("-o").arg(format!("media={media}"));
    cmd.arg("-o").arg("fit-to-page");

    match req.duplex.as_str() {
        "long_edge" => {
            cmd.arg("-o").arg("sides=two-sided-long-edge");
        }
        "short_edge" => {
            cmd.arg("-o").arg("sides=two-sided-short-edge");
        }
        _ => {
            cmd.arg("-o").arg("sides=one-sided");
        }
    }

    cmd.arg(&tmp_pdf);

    let output = cmd
        .output()
        .map_err(|e| format!("印刷コマンド (lp) の実行に失敗しました: {e}"))?;

    // lp は送信時にファイルをスプーラーへコピー済みなので後片付け
    let _ = fs::remove_file(&tmp_pdf);

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("プリンタへの送信に失敗しました: {}", stderr.trim()));
    }
    Ok(())
}

/// Windows: .NET System.Drawing.Printing.PrintDocument でダイアログなし・単一ジョブ直接印刷
#[cfg(target_os = "windows")]
fn print_direct_windows(
    engine: &TiffEngine,
    pages: &[PageItem],
    req: &DirectPrintRequest,
    copies: u32,
) -> Result<(), String> {
    let tmp_dir = std::env::temp_dir().join(format!("tomboviewer_print_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("一時印刷フォルダの作成に失敗しました: {e}"))?;

    let result = (|| -> Result<(), String> {
        let prepared: Vec<Result<PreparedPrintImage, String>> = pages
            .par_iter()
            .map(|p| prepare_page_jpeg(engine, p))
            .collect();

        let mut img_paths = Vec::with_capacity(prepared.len());
        for (i, item) in prepared.into_iter().enumerate() {
            let img = item?;
            let path = tmp_dir.join(format!("page_{:05}.jpg", i + 1));
            fs::write(&path, &img.jpeg_bytes)
                .map_err(|e| format!("印刷用一時画像の書き出しに失敗: {e}"))?;
            img_paths.push(path.to_string_lossy().into_owned());
        }

        let manifest_path = tmp_dir.join("job.json");
        let job_json = serde_json::json!({
            "printerName": req.printer_name,
            "jobTitle": req.job_title.as_deref().unwrap_or("TomboViewer Document"),
            "paperSize": req.paper_size,
            "orientation": req.orientation,
            "margin": req.margin,
            "alignment": req.alignment,
            "copies": copies,
            "duplex": req.duplex,
            "files": img_paths,
        });
        fs::write(&manifest_path, job_json.to_string())
            .map_err(|e| format!("印刷ジョブ設定の書き出しに失敗: {e}"))?;

        let ps_script = r#"
param([string]$JobPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$job = Get-Content -LiteralPath $JobPath -Raw -Encoding UTF8 | ConvertFrom-Json

$doc = New-Object System.Drawing.Printing.PrintDocument
$doc.PrinterSettings.PrinterName = $job.printerName
if (-not $doc.PrinterSettings.IsValid) {
    throw "指定されたプリンタ '$($job.printerName)' が見つかりません。"
}
$doc.DocumentName = $job.jobTitle
$doc.PrinterSettings.Copies = [int16]$job.copies
$doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController

if ($doc.PrinterSettings.CanDuplex) {
    switch ($job.duplex) {
        'long_edge'  { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Vertical }
        'short_edge' { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Horizontal }
        default      { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Simplex }
    }
}

$targetKind = switch ($job.paperSize) {
    'A3'     { [System.Drawing.Printing.PaperKind]::A3 }
    'B5'     { [System.Drawing.Printing.PaperKind]::B5 }
    'Letter' { [System.Drawing.Printing.PaperKind]::Letter }
    default  { [System.Drawing.Printing.PaperKind]::A4 }
}
foreach ($ps in $doc.PrinterSettings.PaperSizes) {
    if ($ps.Kind -eq $targetKind -or $ps.PaperName -match "^$($job.paperSize)\b") {
        $doc.DefaultPageSettings.PaperSize = $ps
        break
    }
}

$marginHundredths = switch ($job.margin) {
    'none'   { 0 }
    'narrow' { 16 }
    default  { 39 }
}
$doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins($marginHundredths, $marginHundredths, $marginHundredths, $marginHundredths)

$script:files = @($job.files)
$script:idx = 0
$script:orientMode = [string]$job.orientation
$script:marginHundredths = [double]$marginHundredths
$script:alignMode = if ($job.alignment) { [string]$job.alignment } else { 'center' }

$doc.add_QueryPageSettings({
    param($sender, $e)
    if ($script:idx -lt $script:files.Count) {
        if ($script:orientMode -eq 'landscape') {
            $e.PageSettings.Landscape = $true
        } elseif ($script:orientMode -eq 'portrait') {
            $e.PageSettings.Landscape = $false
        } else {
            $imgTmp = [System.Drawing.Image]::FromFile($script:files[$script:idx])
            try {
                $e.PageSettings.Landscape = ($imgTmp.Width -gt $imgTmp.Height)
            } finally {
                $imgTmp.Dispose()
            }
        }
    }
})

$doc.add_PrintPage({
    param($sender, $e)
    $file = $script:files[$script:idx]
    $img = [System.Drawing.Image]::FromFile($file)
    try {
        # 物理用紙サイズとハードマージン（1/100インチ単位）
        $pageW = [double]$e.PageBounds.Width
        $pageH = [double]$e.PageBounds.Height
        $hardX = [double]$e.PageSettings.HardMarginX
        $hardY = [double]$e.PageSettings.HardMarginY

        # PrintableArea は縦向き基準で返る仕様のため横向き時は幅・高さを入れ替える
        $paW = [double]$e.PageSettings.PrintableArea.Width
        $paH = [double]$e.PageSettings.PrintableArea.Height
        if ($e.PageSettings.Landscape -and $paW -lt $paH) {
            $tmp = $paW
            $paW = $paH
            $paH = $tmp
        }
        if ($paW -le 0 -or $paH -le 0) {
            $paW = [Math]::Max(10.0, $pageW - $hardX * 2.0)
            $paH = [Math]::Max(10.0, $pageH - $hardY * 2.0)
        }

        $pLeft = $hardX
        $pTop = $hardY
        $pRight = [Math]::Min($pageW, $hardX + $paW)
        $pBottom = [Math]::Min($pageH, $hardY + $paH)
        $m = $script:marginHundredths

        if ($script:alignMode -eq 'top_left') {
            $left = [Math]::Max($m, $pLeft)
            $top = [Math]::Max($m, $pTop)
            $right = [Math]::Min($pageW - $m, $pRight)
            $bottom = [Math]::Min($pageH - $m, $pBottom)
            $availW = [Math]::Max(10.0, $right - $left)
            $availH = [Math]::Max(10.0, $bottom - $top)
            $scale = [Math]::Min($availW / [double]$img.Width, $availH / [double]$img.Height)
            $drawW = [double]$img.Width * $scale
            $drawH = [double]$img.Height * $scale
            $physX = $left
            $physY = $top
        } else {
            # 中央寄せ: 物理用紙の真の中央に配置しつつ、ハードマージン外へのはみ出しを防ぐ対称余白を確保
            $leftPad = [Math]::Max($m, $pLeft)
            $rightPad = [Math]::Max($m, $pageW - $pRight)
            $topPad = [Math]::Max($m, $pTop)
            $bottomPad = [Math]::Max($m, $pageH - $pBottom)
            $symX = [Math]::Max($leftPad, $rightPad)
            $symY = [Math]::Max($topPad, $bottomPad)
            $availW = [Math]::Max(10.0, $pageW - $symX * 2.0)
            $availH = [Math]::Max(10.0, $pageH - $symY * 2.0)
            $scale = [Math]::Min($availW / [double]$img.Width, $availH / [double]$img.Height)
            $drawW = [double]$img.Width * $scale
            $drawH = [double]$img.Height * $scale
            $physX = ($pageW - $drawW) / 2.0
            $physY = ($pageH - $drawH) / 2.0
        }

        # OriginAtMargins=$false では Graphics の (0,0) が印刷可能領域の左上になるため HardMargin を補正
        $drawX = [float]($physX - $hardX)
        $drawY = [float]($physY - $hardY)
        $destRect = New-Object System.Drawing.RectangleF($drawX, $drawY, [float]$drawW, [float]$drawH)

        $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $e.Graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
        $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $e.Graphics.DrawImage($img, $destRect)
    } finally {
        $img.Dispose()
    }
    $script:idx++
    $e.HasMorePages = ($script:idx -lt $script:files.Count)
})

try {
    $doc.Print()
} finally {
    $doc.Dispose()
}
"#;

        let script_path = tmp_dir.join("direct_print.ps1");
        // UTF-8 BOM 付きで書き出し、PowerShell 5.1 でも日本語文字化けを完全防止
        let mut bom_script = vec![0xEF, 0xBB, 0xBF];
        bom_script.extend_from_slice(ps_script.as_bytes());
        fs::write(&script_path, &bom_script)
            .map_err(|e| format!("印刷スクリプトの作成に失敗: {e}"))?;

        let output = Command::new("powershell.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                script_path.to_string_lossy().as_ref(),
                manifest_path.to_string_lossy().as_ref(),
            ])
            .output()
            .map_err(|e| format!("Windows 印刷プロセスの起動に失敗しました: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("ダイレクト印刷に失敗しました: {}", stderr.trim()));
        }
        Ok(())
    })();

    let _ = fs::remove_dir_all(&tmp_dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::AppState;
    use crate::sample_gen::generate_sample_multipage_tiff;

    #[test]
    fn test_build_multipage_pdf_for_direct_print() {
        let tmp_dir = std::env::temp_dir().join(format!("tombo_pdf_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp_dir).unwrap();
        let tif_path = tmp_dir.join("sample.tif");
        let pdf_center = tmp_dir.join("out_center.pdf");
        let pdf_top_left = tmp_dir.join("out_top_left.pdf");

        generate_sample_multipage_tiff(&tif_path, 3).unwrap();
        let state = AppState::new();
        let snap = state
            .open_files(vec![tif_path.to_string_lossy().into_owned()])
            .unwrap();

        build_multipage_pdf(
            &state.engine,
            &snap.pages,
            "A4",
            "landscape",
            "normal",
            "center",
            &pdf_center,
        )
        .expect("中央寄せマルチページPDF生成に成功すること");

        build_multipage_pdf(
            &state.engine,
            &snap.pages,
            "A4",
            "landscape",
            "normal",
            "top_left",
            &pdf_top_left,
        )
        .expect("左上寄せマルチページPDF生成に成功すること");

        let bytes_center = fs::read(&pdf_center).unwrap();
        let bytes_top_left = fs::read(&pdf_top_left).unwrap();
        assert!(bytes_center.starts_with(b"%PDF-1.4\n"));
        assert!(bytes_top_left.starts_with(b"%PDF-1.4\n"));
        let text_center = String::from_utf8_lossy(&bytes_center);
        let text_top_left = String::from_utf8_lossy(&bytes_top_left);
        assert!(text_center.contains("/Count 3"));
        assert!(text_center.contains("%%EOF"));
        assert!(text_top_left.contains("/Count 3"));
        // 縦長サンプル画像を横長用紙に配置したとき、中央寄せと左上寄せで描画座標が異なること
        assert_ne!(bytes_center, bytes_top_left);
        assert!(text_top_left.contains(" 28.35 "));

        // プリンタ一覧取得もクラッシュせず完了すること（0台環境でも Ok）
        let _ = list_printers().expect("list_printers はエラーにならないこと");

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
