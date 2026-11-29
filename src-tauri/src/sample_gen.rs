use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;
use tiff::encoder::colortype::{Gray8, RGB8};
use tiff::encoder::{Compression, DeflateLevel, Predictor, Rational, TiffEncoder};
use tiff::tags::ResolutionUnit;

/// 動作検証・即体験用のマルチページスキャン文書風TIFFを高速生成する
pub fn generate_sample_multipage_tiff(path: &Path, page_count: usize) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("出力先フォルダ作成失敗: {e}"))?;
    }

    let file = File::create(path).map_err(|e| format!("サンプルファイル作成失敗: {e}"))?;
    let mut writer = BufWriter::with_capacity(512 * 1024, file);
    let mut encoder = TiffEncoder::new(&mut writer)
        .map_err(|e| format!("TIFFエンコーダ初期化失敗: {e}"))?
        .with_compression(Compression::Deflate(DeflateLevel::Fast))
        .with_predictor(Predictor::Horizontal);

    for page_idx in 0..page_count {
        let page_num = page_idx + 1;
        // 表紙・章扉はカラー、それ以外はスキャン文書風のグレースケール（一部横向き混在）
        let is_color = page_num == 1 || page_num % 5 == 0;
        let is_landscape = page_num % 7 == 0;
        let (w, h) = if is_landscape { (1400u32, 1000u32) } else { (1000u32, 1400u32) };

        if is_color {
            let buf = render_color_doc_page(w, h, page_num, page_count);
            let mut ie = encoder
                .new_image::<RGB8>(w, h)
                .map_err(|e| format!("カラーページ生成失敗: {e}"))?;
            ie.resolution_unit(ResolutionUnit::Inch);
            ie.x_resolution(Rational { n: 200, d: 1 });
            ie.y_resolution(Rational { n: 200, d: 1 });
            ie.write_data(&buf)
                .map_err(|e| format!("カラーページ書込失敗: {e}"))?;
        } else {
            let buf = render_gray_scan_page(w, h, page_num, page_count);
            let mut ie = encoder
                .new_image::<Gray8>(w, h)
                .map_err(|e| format!("グレースケールページ生成失敗: {e}"))?;
            ie.resolution_unit(ResolutionUnit::Inch);
            ie.x_resolution(Rational { n: 300, d: 1 });
            ie.y_resolution(Rational { n: 300, d: 1 });
            ie.write_data(&buf)
                .map_err(|e| format!("グレースケールページ書込失敗: {e}"))?;
        }
    }

    drop(encoder);
    writer.flush().map_err(|e| format!("フラッシュ失敗: {e}"))?;
    Ok(())
}

/// カラー表紙・レポートページをレンダリング
fn render_color_doc_page(w: u32, h: u32, page_num: usize, total: usize) -> Vec<u8> {
    let mut buf = vec![248u8; (w * h * 3) as usize];
    let accent: [u8; 3] = match page_num % 3 {
        1 => [14, 116, 144],  // シアン系
        2 => [30, 64, 175],   // インディゴ系
        _ => [15, 118, 110],  // ティール系
    };

    // ヘッダーバナー
    fill_rect_rgb(&mut buf, w, h, 0, 0, w, 170, accent);
    fill_rect_rgb(&mut buf, w, h, 0, 170, w, 10, [56, 189, 248]);

    // ページ左側の装飾バー
    fill_rect_rgb(&mut buf, w, h, 64, 230, 14, 140, accent);

    // タイトル風ブロック
    fill_rect_rgb(&mut buf, w, h, 104, 240, 520, 36, [24, 34, 48]);
    fill_rect_rgb(&mut buf, w, h, 104, 296, 360, 22, [100, 116, 139]);

    // 棒グラフ風の図表エリア
    fill_rect_rgb(&mut buf, w, h, 80, 420, w.saturating_sub(160), 340, [241, 245, 249]);
    stroke_rect_rgb(&mut buf, w, h, 80, 420, w.saturating_sub(160), 340, 3, [203, 213, 225]);
    for i in 0..7u32 {
        let bh = 60 + ((page_num as u32 * 37 + i * 53) % 210);
        let bx = 130 + i * 105;
        let by = 720 - bh;
        let bar_color = if i % 2 == 0 { accent } else { [56, 189, 248] };
        fill_rect_rgb(&mut buf, w, h, bx, by, 64, bh, bar_color);
    }

    // 本文ダミーテキスト行
    let mut y = 820;
    while y + 24 < h.saturating_sub(120) {
        let line_w = 520 + ((y * 17 + page_num as u32 * 41) % 300);
        fill_rect_rgb(&mut buf, w, h, 80, y, line_w.min(w - 160), 14, [71, 85, 105]);
        y += 34;
    }

    // 大きなページ番号を右上＆フッターに描画
    draw_big_number_rgb(&mut buf, w, h, w.saturating_sub(240), 42, page_num, 14, [255, 255, 255]);
    draw_big_number_rgb(&mut buf, w, h, w / 2 - 40, h.saturating_sub(84), page_num, 8, accent);
    let _ = total;

    // トンボ（四隅のレジストレーションマーク）
    draw_tombo_rgb(&mut buf, w, h, [148, 163, 184]);
    buf
}

/// スキャン文書風のグレースケールページをレンダリング
fn render_gray_scan_page(w: u32, h: u32, page_num: usize, _total: usize) -> Vec<u8> {
    let mut buf = vec![250u8; (w * h) as usize];

    // 文書外枠とヘッダー線
    stroke_rect_gray(&mut buf, w, h, 56, 56, w - 112, h - 112, 2, 180);
    fill_rect_gray(&mut buf, w, h, 80, 145, w - 160, 3, 40);

    // 文書タイトル風バー
    fill_rect_gray(&mut buf, w, h, 84, 88, 340, 30, 35);

    // 承認印風スタンプ（右上）
    stroke_rect_gray(&mut buf, w, h, w - 210, 76, 110, 52, 2, 90);
    fill_rect_gray(&mut buf, w, h, w - 196, 94, 82, 14, 110);

    // 表組み
    let table_top = 185u32;
    let table_h = 260u32;
    stroke_rect_gray(&mut buf, w, h, 84, table_top, w - 168, table_h, 2, 70);
    fill_rect_gray(&mut buf, w, h, 84, table_top, w - 168, 44, 222);
    for row in 1..5u32 {
        let ry = table_top + 44 + row * 54;
        if ry < table_top + table_h {
            fill_rect_gray(&mut buf, w, h, 84, ry, w - 168, 1, 140);
        }
    }
    fill_rect_gray(&mut buf, w, h, 280, table_top, 1, table_h, 140);
    fill_rect_gray(&mut buf, w, h, 580, table_top, 1, table_h, 140);

    // 本文ダミー行
    let mut y = 490u32;
    let mut line_idx = 0u32;
    while y + 18 < h - 140 {
        if line_idx % 6 == 0 {
            fill_rect_gray(&mut buf, w, h, 84, y, 240, 18, 30);
            y += 34;
        } else {
            let max_w = w - 180;
            let lw = if line_idx % 6 == 5 {
                max_w * 55 / 100
            } else {
                max_w - ((page_num as u32 * 29 + line_idx * 47) % 140)
            };
            fill_rect_gray(&mut buf, w, h, 96, y, lw.min(max_w), 10, 58);
            y += 26;
        }
        line_idx += 1;
    }

    // 中央透かし風＆フッターのページ番号
    draw_big_number_gray(&mut buf, w, h, w / 2 - 90, h / 2 - 70, page_num, 22, 224);
    draw_big_number_gray(&mut buf, w, h, w / 2 - 36, h - 100, page_num, 8, 40);

    buf
}

fn fill_rect_rgb(buf: &mut [u8], w: u32, h: u32, x: u32, y: u32, rw: u32, rh: u32, c: [u8; 3]) {
    let x1 = (x + rw).min(w);
    let y1 = (y + rh).min(h);
    for py in y.min(h)..y1 {
        for px in x.min(w)..x1 {
            let i = ((py * w + px) * 3) as usize;
            buf[i] = c[0];
            buf[i + 1] = c[1];
            buf[i + 2] = c[2];
        }
    }
}

fn stroke_rect_rgb(
    buf: &mut [u8],
    w: u32,
    h: u32,
    x: u32,
    y: u32,
    rw: u32,
    rh: u32,
    t: u32,
    c: [u8; 3],
) {
    fill_rect_rgb(buf, w, h, x, y, rw, t, c);
    fill_rect_rgb(buf, w, h, x, y + rh.saturating_sub(t), rw, t, c);
    fill_rect_rgb(buf, w, h, x, y, t, rh, c);
    fill_rect_rgb(buf, w, h, x + rw.saturating_sub(t), y, t, rh, c);
}

fn fill_rect_gray(buf: &mut [u8], w: u32, h: u32, x: u32, y: u32, rw: u32, rh: u32, v: u8) {
    let x1 = (x + rw).min(w);
    let y1 = (y + rh).min(h);
    for py in y.min(h)..y1 {
        let start = (py * w + x.min(w)) as usize;
        let end = (py * w + x1) as usize;
        buf[start..end].fill(v);
    }
}

fn stroke_rect_gray(
    buf: &mut [u8],
    w: u32,
    h: u32,
    x: u32,
    y: u32,
    rw: u32,
    rh: u32,
    t: u32,
    v: u8,
) {
    fill_rect_gray(buf, w, h, x, y, rw, t, v);
    fill_rect_gray(buf, w, h, x, y + rh.saturating_sub(t), rw, t, v);
    fill_rect_gray(buf, w, h, x, y, t, rh, v);
    fill_rect_gray(buf, w, h, x + rw.saturating_sub(t), y, t, rh, v);
}

fn draw_tombo_rgb(buf: &mut [u8], w: u32, h: u32, c: [u8; 3]) {
    let m = 26u32;
    let len = 24u32;
    fill_rect_rgb(buf, w, h, m, m + len / 2, len, 2, c);
    fill_rect_rgb(buf, w, h, m + len / 2, m, 2, len, c);
    fill_rect_rgb(buf, w, h, w - m - len, m + len / 2, len, 2, c);
    fill_rect_rgb(buf, w, h, w - m - len / 2, m, 2, len, c);
    fill_rect_rgb(buf, w, h, m, h - m - len / 2, len, 2, c);
    fill_rect_rgb(buf, w, h, m + len / 2, h - m - len, 2, len, c);
    fill_rect_rgb(buf, w, h, w - m - len, h - m - len / 2, len, 2, c);
    fill_rect_rgb(buf, w, h, w - m - len / 2, h - m - len, 2, len, c);
}

const DIGITS: [[u8; 7]; 10] = [
    [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
    [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
    [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
    [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
    [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
    [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
    [0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110],
    [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
    [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
    [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b11100],
];

fn draw_big_number_rgb(
    buf: &mut [u8],
    w: u32,
    h: u32,
    x: u32,
    y: u32,
    num: usize,
    scale: u32,
    c: [u8; 3],
) {
    let s = num.to_string();
    for (idx, ch) in s.chars().enumerate() {
        let Some(d) = ch.to_digit(10) else { continue };
        let ox = x + idx as u32 * (6 * scale);
        for (ry, row) in DIGITS[d as usize].iter().enumerate() {
            for rx in 0..5u32 {
                if (row & (1 << (4 - rx))) != 0 {
                    fill_rect_rgb(buf, w, h, ox + rx * scale, y + ry as u32 * scale, scale, scale, c);
                }
            }
        }
    }
}

fn draw_big_number_gray(
    buf: &mut [u8],
    w: u32,
    h: u32,
    x: u32,
    y: u32,
    num: usize,
    scale: u32,
    v: u8,
) {
    let s = num.to_string();
    for (idx, ch) in s.chars().enumerate() {
        let Some(d) = ch.to_digit(10) else { continue };
        let ox = x + idx as u32 * (6 * scale);
        for (ry, row) in DIGITS[d as usize].iter().enumerate() {
            for rx in 0..5u32 {
                if (row & (1 << (4 - rx))) != 0 {
                    fill_rect_gray(buf, w, h, ox + rx * scale, y + ry as u32 * scale, scale, scale, v);
                }
            }
        }
    }
}
