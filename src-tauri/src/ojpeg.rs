use crate::tiff_engine::RawPageMeta;
use image::{DynamicImage, ImageFormat};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Old-Style JPEG (Compression = 6) ページのデコード用メタデータ
#[derive(Debug, Clone)]
pub struct OjpegPageData {
    pub width: u32,
    pub height: u32,
    pub samples_per_pixel: u16,
    pub interchange_offset: Option<u64>,
    pub interchange_length: Option<u64>,
    pub strip_offsets: Vec<u64>,
    pub strip_byte_counts: Vec<u64>,
    pub q_tables: Vec<u64>,
    pub dc_tables: Vec<u64>,
    pub ac_tables: Vec<u64>,
    pub restart_interval: u16,
    pub subsampling: (u16, u16),
}

/// 低レベルIFDスキャン結果（1ページ分）
#[derive(Debug, Clone)]
pub struct ScannedPage {
    pub meta: RawPageMeta,
    pub ojpeg: Option<OjpegPageData>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Endian {
    Little,
    Big,
}

fn read_u16(buf: &[u8], endian: Endian) -> u16 {
    match endian {
        Endian::Little => u16::from_le_bytes([buf[0], buf[1]]),
        Endian::Big => u16::from_be_bytes([buf[0], buf[1]]),
    }
}

fn read_u32(buf: &[u8], endian: Endian) -> u32 {
    match endian {
        Endian::Little => u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]),
        Endian::Big => u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]),
    }
}

fn read_u64(buf: &[u8], endian: Endian) -> u64 {
    match endian {
        Endian::Little => u64::from_le_bytes([
            buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7],
        ]),
        Endian::Big => u64::from_be_bytes([
            buf[0], buf[1], buf[2], buf[3], buf[4], buf[5], buf[6], buf[7],
        ]),
    }
}

fn read_exact_at(file: &mut File, offset: u64, len: usize) -> Result<Vec<u8>, String> {
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| format!("シーク失敗 (@{offset}): {e}"))?;
    let mut buf = vec![0u8; len];
    file.read_exact(&mut buf)
        .map_err(|e| format!("読み込み失敗 (@{offset}, {len} bytes): {e}"))?;
    Ok(buf)
}

#[derive(Debug, Clone)]
struct IfdEntry {
    tag: u16,
    field_type: u16,
    count: u64,
    raw_value_bytes: [u8; 8],
    value_offset: u64,
    is_big: bool,
}

impl IfdEntry {
    fn type_size(field_type: u16) -> usize {
        match field_type {
            1 | 2 | 6 | 7 => 1,
            3 | 8 => 2,
            4 | 9 | 11 | 13 => 4,
            5 | 10 | 12 | 16 | 17 | 18 => 8,
            _ => 1,
        }
    }

    fn inline_capacity(&self) -> usize {
        if self.is_big { 8 } else { 4 }
    }

    fn read_u64_vec(&self, file: &mut File, endian: Endian) -> Result<Vec<u64>, String> {
        let elem_size = Self::type_size(self.field_type);
        let total_bytes = (self.count as usize).saturating_mul(elem_size);
        let bytes = if total_bytes <= self.inline_capacity() {
            self.raw_value_bytes[..total_bytes].to_vec()
        } else {
            read_exact_at(file, self.value_offset, total_bytes)?
        };

        let mut out = Vec::with_capacity(self.count as usize);
        for chunk in bytes.chunks_exact(elem_size) {
            let v = match self.field_type {
                1 | 6 | 7 => chunk[0] as u64,
                3 | 8 => read_u16(chunk, endian) as u64,
                4 | 9 | 13 => read_u32(chunk, endian) as u64,
                16 | 17 | 18 => read_u64(chunk, endian),
                _ => 0,
            };
            out.push(v);
        }
        Ok(out)
    }

    fn read_first_u64(&self, file: &mut File, endian: Endian) -> Option<u64> {
        self.read_u64_vec(file, endian).ok()?.into_iter().next()
    }

    fn read_rational_f64(&self, file: &mut File, endian: Endian) -> Option<f64> {
        if self.field_type != 5 || self.count == 0 {
            return None;
        }
        let bytes = if self.is_big {
            self.raw_value_bytes.to_vec()
        } else {
            read_exact_at(file, self.value_offset, 8).ok()?
        };
        let num = read_u32(&bytes[0..4], endian) as f64;
        let den = read_u32(&bytes[4..8], endian) as f64;
        if den <= 0.0 || !num.is_finite() {
            return None;
        }
        Some(num / den)
    }
}

/// 標準TIFF(42)およびBigTIFF(43)の全IFDを高速スキャン（OJPEG含む未対応圧縮でも失敗しない）
pub fn scan_all_ifds(path: &Path) -> Result<Vec<ScannedPage>, String> {
    let mut file = File::open(path)
        .map_err(|e| format!("ファイルを開けませんでした ({}): {e}", path.display()))?;
    let file_len = file
        .metadata()
        .map_err(|e| format!("メタデータ取得失敗: {e}"))?
        .len();
    if file_len < 8 {
        return Err("TIFFヘッダーが短すぎます".to_string());
    }

    let hdr = read_exact_at(&mut file, 0, 8)?;
    let endian = match &hdr[0..2] {
        b"II" => Endian::Little,
        b"MM" => Endian::Big,
        _ => return Err("有効なTIFFバイトオーダーではありません".to_string()),
    };
    let magic = read_u16(&hdr[2..4], endian);
    let is_big = match magic {
        42 => false,
        43 => true,
        _ => return Err(format!("未対応のTIFFマジック番号です: {magic}")),
    };

    let mut ifd_offset = if is_big {
        let big_hdr = read_exact_at(&mut file, 0, 16)?;
        read_u64(&big_hdr[8..16], endian)
    } else {
        read_u32(&hdr[4..8], endian) as u64
    };

    let mut pages = Vec::new();
    let mut visited = std::collections::HashSet::new();

    while ifd_offset != 0 && ifd_offset < file_len && pages.len() < 100_000 {
        if !visited.insert(ifd_offset) {
            break;
        }

        let (entries, next_offset) = read_ifd(&mut file, ifd_offset, endian, is_big)?;
        let scanned = parse_entries_to_scanned_page(&mut file, &entries, endian)?;
        pages.push(scanned);
        ifd_offset = next_offset;
    }

    if pages.is_empty() {
        return Err("TIFF内にページが見つかりませんでした".to_string());
    }
    Ok(pages)
}

fn read_ifd(
    file: &mut File,
    offset: u64,
    endian: Endian,
    is_big: bool,
) -> Result<(Vec<IfdEntry>, u64), String> {
    if !is_big {
        let cnt_bytes = read_exact_at(file, offset, 2)?;
        let count = read_u16(&cnt_bytes, endian) as usize;
        let body = read_exact_at(file, offset + 2, count * 12 + 4)?;
        let mut entries = Vec::with_capacity(count);
        for i in 0..count {
            let chunk = &body[i * 12..(i + 1) * 12];
            let mut raw = [0u8; 8];
            raw[..4].copy_from_slice(&chunk[8..12]);
            entries.push(IfdEntry {
                tag: read_u16(&chunk[0..2], endian),
                field_type: read_u16(&chunk[2..4], endian),
                count: read_u32(&chunk[4..8], endian) as u64,
                raw_value_bytes: raw,
                value_offset: read_u32(&chunk[8..12], endian) as u64,
                is_big: false,
            });
        }
        let next_ifd = read_u32(&body[count * 12..count * 12 + 4], endian) as u64;
        Ok((entries, next_ifd))
    } else {
        let cnt_bytes = read_exact_at(file, offset, 8)?;
        let count = read_u64(&cnt_bytes, endian) as usize;
        let body = read_exact_at(file, offset + 8, count * 20 + 8)?;
        let mut entries = Vec::with_capacity(count);
        for i in 0..count {
            let chunk = &body[i * 20..(i + 1) * 20];
            let mut raw = [0u8; 8];
            raw.copy_from_slice(&chunk[12..20]);
            entries.push(IfdEntry {
                tag: read_u16(&chunk[0..2], endian),
                field_type: read_u16(&chunk[2..4], endian),
                count: read_u64(&chunk[4..12], endian),
                raw_value_bytes: raw,
                value_offset: read_u64(&chunk[12..20], endian),
                is_big: true,
            });
        }
        let next_ifd = read_u64(&body[count * 20..count * 20 + 8], endian);
        Ok((entries, next_ifd))
    }
}

fn parse_entries_to_scanned_page(
    file: &mut File,
    entries: &[IfdEntry],
    endian: Endian,
) -> Result<ScannedPage, String> {
    let find = |tag: u16| entries.iter().find(|e| e.tag == tag);

    let width = find(256)
        .and_then(|e| e.read_first_u64(file, endian))
        .ok_or_else(|| "ImageWidth タグが見つかりません".to_string())? as u32;
    let height = find(257)
        .and_then(|e| e.read_first_u64(file, endian))
        .ok_or_else(|| "ImageLength タグが見つかりません".to_string())? as u32;

    let bps_vec = find(258)
        .and_then(|e| e.read_u64_vec(file, endian).ok())
        .unwrap_or_else(|| vec![1]);
    let bits_per_sample = bps_vec.first().copied().unwrap_or(8) as u16;

    let samples_per_pixel = find(277)
        .and_then(|e| e.read_first_u64(file, endian))
        .unwrap_or(bps_vec.len().max(1) as u64) as u16;

    let compression_code = find(259)
        .and_then(|e| e.read_first_u64(file, endian))
        .unwrap_or(1) as u16;

    let photometric = find(262)
        .and_then(|e| e.read_first_u64(file, endian))
        .unwrap_or(1) as u16;

    let orientation = find(274)
        .and_then(|e| e.read_first_u64(file, endian))
        .unwrap_or(1) as u16;

    let res_unit = find(296)
        .and_then(|e| e.read_first_u64(file, endian))
        .unwrap_or(2) as u16;

    let convert_dpi = |v: Option<f64>| -> Option<f64> {
        let raw = v?;
        if !raw.is_finite() || raw <= 0.0 {
            return None;
        }
        let dpi = if res_unit == 3 { raw * 2.54 } else { raw };
        Some((dpi * 10.0).round() / 10.0)
    };

    let x_dpi = convert_dpi(find(282).and_then(|e| e.read_rational_f64(file, endian)));
    let y_dpi = convert_dpi(find(283).and_then(|e| e.read_rational_f64(file, endian)));

    let compression = match compression_code {
        1 => "非圧縮".to_string(),
        2 => "CCITT Huffman".to_string(),
        3 => "CCITT G3".to_string(),
        4 => "CCITT G4".to_string(),
        5 => "LZW".to_string(),
        6 => "JPEG (Old-Style)".to_string(),
        7 => "JPEG".to_string(),
        8 | 32946 => "Deflate".to_string(),
        32773 => "PackBits".to_string(),
        50000 => "Zstd".to_string(),
        other => format!("Code({other})"),
    };

    let color_type = match (photometric, samples_per_pixel, bits_per_sample) {
        (0 | 1, 1, 1) => "モノクロ 1-bit".to_string(),
        (0 | 1, 1, b) => format!("グレースケール {b}-bit"),
        (0 | 1, 2, b) => format!("グレースケール+Alpha {b}-bit"),
        (2, 3, b) => format!("RGB {b}-bit"),
        (2, 4, b) => format!("RGBA {b}-bit"),
        (3, _, b) => format!("パレット {b}-bit"),
        (5, 4, b) => format!("CMYK {b}-bit"),
        (5, 5, b) => format!("CMYKA {b}-bit"),
        (6, _, b) => format!("YCbCr {b}-bit"),
        (8, _, b) => format!("CIE Lab {b}-bit"),
        _ => format!("{samples_per_pixel}ch {bits_per_sample}-bit"),
    };

    let ojpeg = if compression_code == 6 {
        let interchange_offset = find(513).and_then(|e| e.read_first_u64(file, endian));
        let interchange_length = find(514).and_then(|e| e.read_first_u64(file, endian));
        let strip_offsets = find(273)
            .and_then(|e| e.read_u64_vec(file, endian).ok())
            .unwrap_or_default();
        let strip_byte_counts = find(279)
            .and_then(|e| e.read_u64_vec(file, endian).ok())
            .unwrap_or_default();
        let q_tables = find(519)
            .and_then(|e| e.read_u64_vec(file, endian).ok())
            .unwrap_or_default();
        let dc_tables = find(520)
            .and_then(|e| e.read_u64_vec(file, endian).ok())
            .unwrap_or_default();
        let ac_tables = find(521)
            .and_then(|e| e.read_u64_vec(file, endian).ok())
            .unwrap_or_default();
        let restart_interval = find(515)
            .and_then(|e| e.read_first_u64(file, endian))
            .unwrap_or(0) as u16;
        let subs = find(530)
            .and_then(|e| e.read_u64_vec(file, endian).ok())
            .unwrap_or_else(|| vec![2, 2]);
        let subsampling = (
            subs.first().copied().unwrap_or(2) as u16,
            subs.get(1).copied().unwrap_or(2) as u16,
        );

        Some(OjpegPageData {
            width,
            height,
            samples_per_pixel,
            interchange_offset,
            interchange_length,
            strip_offsets,
            strip_byte_counts,
            q_tables,
            dc_tables,
            ac_tables,
            restart_interval,
            subsampling,
        })
    } else {
        None
    };

    Ok(ScannedPage {
        meta: RawPageMeta {
            width,
            height,
            color_type,
            compression,
            bits_per_sample,
            samples_per_pixel,
            x_dpi,
            y_dpi,
            orientation,
        },
        ojpeg,
    })
}

/// OJPEG ページから標準 JPEG バイトストリームを抽出または再構成する
/// （完全JPEG埋め込みパターンと旧式テーブル＋分割ストリップパターンの両方をサポート）
pub fn extract_ojpeg_stream(path: &Path, info: &OjpegPageData) -> Result<Vec<u8>, String> {
    let mut file = File::open(path)
        .map_err(|e| format!("OJPEGファイルのオープンに失敗: {e}"))?;
    let file_len = file
        .metadata()
        .map_err(|e| format!("ファイルサイズ取得失敗: {e}"))?
        .len();

    // パターン1: JPEGInterchangeFormat (513) が存在するケース（日本の複合機・図面スキャナの大半）
    if let Some(joff) = info.interchange_offset {
        let jlen = info
            .interchange_length
            .unwrap_or_else(|| file_len.saturating_sub(joff));
        if joff < file_len && jlen >= 4 {
            let safe_len = jlen.min(file_len - joff) as usize;
            let mut jpeg = read_exact_at(&mut file, joff, safe_len)?;

            // 先頭が SOI (FF D8) かつ末尾付近に EOI (FF D9) が含まれていればそのまま完全JPEG！
            if jpeg.starts_with(&[0xFF, 0xD8]) {
                let has_eoi = jpeg.windows(2).rev().take(64).any(|w| w == [0xFF, 0xD9]);
                if has_eoi {
                    return Ok(jpeg);
                }

                // ヘッダーだけ格納され、画像本体が別オフセットの StripOffsets にある場合は結合
                let strips_distinct = info
                    .strip_offsets
                    .first()
                    .map(|&s| s != joff)
                    .unwrap_or(false);
                if strips_distinct {
                    append_strips(&mut file, file_len, info, &mut jpeg)?;
                }
                if !jpeg.ends_with(&[0xFF, 0xD9]) {
                    jpeg.extend_from_slice(&[0xFF, 0xD9]);
                }
                return Ok(jpeg);
            }
        }
    }

    // パターン2: StripOffsets[0] が直接 SOI (FF D8) で始まっているケース
    if let (Some(&first_off), Some(&first_len)) =
        (info.strip_offsets.first(), info.strip_byte_counts.first())
    {
        if first_off < file_len && first_len >= 4 {
            let head = read_exact_at(&mut file, first_off, 2)?;
            if head == [0xFF, 0xD8] {
                let mut jpeg = Vec::new();
                append_strips(&mut file, file_len, info, &mut jpeg)?;
                if !jpeg.ends_with(&[0xFF, 0xD9]) {
                    jpeg.extend_from_slice(&[0xFF, 0xD9]);
                }
                return Ok(jpeg);
            }
        }
    }

    // パターン3: 完全旧式 OJPEG（JPEGQTables / JPEGDCTables / JPEGACTables + 生ストリップ）
    if !info.q_tables.is_empty() && !info.strip_offsets.is_empty() {
        let mut jpeg = Vec::with_capacity(64 * 1024);
        // SOI
        jpeg.extend_from_slice(&[0xFF, 0xD8]);

        // DQT (量子化テーブル: 各64バイト)
        for (idx, &qoff) in info.q_tables.iter().enumerate() {
            if qoff + 64 <= file_len {
                let qdata = read_exact_at(&mut file, qoff, 64)?;
                jpeg.extend_from_slice(&[0xFF, 0xDB, 0x00, 67, idx as u8]);
                jpeg.extend_from_slice(&qdata);
            }
        }

        // DHT (DC ハフマンテーブル)
        for (idx, &doff) in info.dc_tables.iter().enumerate() {
            if doff + 16 <= file_len {
                let counts = read_exact_at(&mut file, doff, 16)?;
                let sum: usize = counts.iter().map(|&c| c as usize).sum();
                if doff + 16 + sum as u64 <= file_len {
                    let syms = read_exact_at(&mut file, doff + 16, sum)?;
                    let seg_len = (2 + 1 + 16 + sum) as u16;
                    jpeg.extend_from_slice(&[0xFF, 0xC4]);
                    jpeg.extend_from_slice(&seg_len.to_be_bytes());
                    jpeg.push(idx as u8); // class=0 (DC), id=idx
                    jpeg.extend_from_slice(&counts);
                    jpeg.extend_from_slice(&syms);
                }
            }
        }

        // DHT (AC ハフマンテーブル)
        for (idx, &aoff) in info.ac_tables.iter().enumerate() {
            if aoff + 16 <= file_len {
                let counts = read_exact_at(&mut file, aoff, 16)?;
                let sum: usize = counts.iter().map(|&c| c as usize).sum();
                if aoff + 16 + sum as u64 <= file_len {
                    let syms = read_exact_at(&mut file, aoff + 16, sum)?;
                    let seg_len = (2 + 1 + 16 + sum) as u16;
                    jpeg.extend_from_slice(&[0xFF, 0xC4]);
                    jpeg.extend_from_slice(&seg_len.to_be_bytes());
                    jpeg.push(0x10 | (idx as u8)); // class=1 (AC), id=idx
                    jpeg.extend_from_slice(&counts);
                    jpeg.extend_from_slice(&syms);
                }
            }
        }

        // DRI (リスタートインターバル)
        if info.restart_interval > 0 {
            jpeg.extend_from_slice(&[0xFF, 0xDD, 0x00, 0x04]);
            jpeg.extend_from_slice(&info.restart_interval.to_be_bytes());
        }

        // SOF0 (Baseline DCT)
        let ncomp = info.samples_per_pixel.clamp(1, 4) as u8;
        let sof_len = (8 + 3 * ncomp as u16).to_be_bytes();
        jpeg.extend_from_slice(&[0xFF, 0xC0]);
        jpeg.extend_from_slice(&sof_len);
        jpeg.push(8); // precision 8-bit
        jpeg.extend_from_slice(&(info.height.min(65535) as u16).to_be_bytes());
        jpeg.extend_from_slice(&(info.width.min(65535) as u16).to_be_bytes());
        jpeg.push(ncomp);
        for c in 0..ncomp {
            let sampling = if c == 0 && ncomp == 3 {
                ((info.subsampling.0.clamp(1, 4) as u8) << 4)
                    | (info.subsampling.1.clamp(1, 4) as u8)
            } else {
                0x11
            };
            let qid = (c as usize).min(info.q_tables.len().saturating_sub(1)) as u8;
            jpeg.extend_from_slice(&[c + 1, sampling, qid]);
        }

        // SOS
        let sos_len = (6 + 2 * ncomp as u16).to_be_bytes();
        jpeg.extend_from_slice(&[0xFF, 0xDA]);
        jpeg.extend_from_slice(&sos_len);
        jpeg.push(ncomp);
        for c in 0..ncomp {
            let dc_id = (c as usize).min(info.dc_tables.len().saturating_sub(1)) as u8;
            let ac_id = (c as usize).min(info.ac_tables.len().saturating_sub(1)) as u8;
            jpeg.extend_from_slice(&[c + 1, (dc_id << 4) | ac_id]);
        }
        jpeg.extend_from_slice(&[0x00, 0x3F, 0x00]);

        append_strips(&mut file, file_len, info, &mut jpeg)?;
        if !jpeg.ends_with(&[0xFF, 0xD9]) {
            jpeg.extend_from_slice(&[0xFF, 0xD9]);
        }
        return Ok(jpeg);
    }

    Err("OJPEG (Old-Style JPEG) データの抽出に対応できない構造です".to_string())
}

fn append_strips(
    file: &mut File,
    file_len: u64,
    info: &OjpegPageData,
    out: &mut Vec<u8>,
) -> Result<(), String> {
    for (&off, &cnt) in info
        .strip_offsets
        .iter()
        .zip(info.strip_byte_counts.iter())
    {
        if off >= file_len || cnt == 0 {
            continue;
        }
        let safe_len = cnt.min(file_len - off) as usize;
        let strip = read_exact_at(file, off, safe_len)?;
        out.extend_from_slice(&strip);
    }
    Ok(())
}

/// OJPEG ページを DynamicImage としてデコード
pub fn decode_ojpeg_page(path: &Path, info: &OjpegPageData) -> Result<DynamicImage, String> {
    let jpeg_bytes = extract_ojpeg_stream(path, info)?;
    image::load_from_memory_with_format(&jpeg_bytes, ImageFormat::Jpeg)
        .map_err(|e| format!("OJPEG画像のデコードに失敗しました: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{AppState, ExportCompression};
    use image::codecs::jpeg::JpegEncoder;
    use std::fs;
    use std::io::Write;
    use uuid::Uuid;

    /// 最小の Old-Style JPEG (Compression=6, JPEGInterchangeFormat=513) TIFF を組み立てて検証
    #[test]
    fn test_ojpeg_interchange_open_render_and_save() {
        let tmp_dir = std::env::temp_dir().join(format!("tombo_ojpeg_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp_dir).unwrap();
        let ojpeg_path = tmp_dir.join("synthetic_ojpeg.tif");

        // 16x12 のテスト画像を JPEG エンコード
        let (w, h) = (16u32, 12u32);
        let rgb = vec![180u8; (w * h * 3) as usize];
        let mut jpeg_data = Vec::new();
        {
            let mut enc = JpegEncoder::new_with_quality(&mut jpeg_data, 90);
            enc.encode(&rgb, w, h, image::ExtendedColorType::Rgb8)
                .unwrap();
        }

        // Little-endian TIFF (IFD@8, 9エントリ, JPEG本体は直後)
        let num_entries: u16 = 9;
        let jpeg_offset: u32 = 8 + 2 + (num_entries as u32) * 12 + 4;
        let jpeg_len: u32 = jpeg_data.len() as u32;

        let mut tiff = Vec::new();
        tiff.extend_from_slice(b"II");
        tiff.extend_from_slice(&42u16.to_le_bytes());
        tiff.extend_from_slice(&8u32.to_le_bytes());
        tiff.extend_from_slice(&num_entries.to_le_bytes());

        let mut push_entry = |tag: u16, typ: u16, cnt: u32, val: u32| {
            tiff.extend_from_slice(&tag.to_le_bytes());
            tiff.extend_from_slice(&typ.to_le_bytes());
            tiff.extend_from_slice(&cnt.to_le_bytes());
            tiff.extend_from_slice(&val.to_le_bytes());
        };
        push_entry(256, 4, 1, w); // ImageWidth
        push_entry(257, 4, 1, h); // ImageLength
        push_entry(259, 3, 1, 6); // Compression = OJPEG (6)
        push_entry(262, 3, 1, 6); // Photometric = YCbCr
        push_entry(273, 4, 1, jpeg_offset); // StripOffsets
        push_entry(277, 3, 1, 3); // SamplesPerPixel
        push_entry(279, 4, 1, jpeg_len); // StripByteCounts
        push_entry(513, 4, 1, jpeg_offset); // JPEGInterchangeFormat
        push_entry(514, 4, 1, jpeg_len); // JPEGInterchangeFormatLength
        tiff.extend_from_slice(&0u32.to_le_bytes()); // Next IFD = 0
        tiff.extend_from_slice(&jpeg_data);

        let mut f = File::create(&ojpeg_path).unwrap();
        f.write_all(&tiff).unwrap();

        let state = AppState::new();
        let snap = state
            .open_files(vec![ojpeg_path.to_string_lossy().into_owned()])
            .unwrap();
        assert_eq!(snap.pages.len(), 1);
        assert_eq!(snap.pages[0].width, w);
        assert_eq!(snap.pages[0].height, h);
        assert_eq!(snap.pages[0].compression, "JPEG (Old-Style)");

        // フル表示はゼロ再エンコード JPEG として配信されること
        let full = state
            .engine
            .get_full_page(snap.pages[0].source_id, 0)
            .unwrap();
        assert_eq!(full.mime, "image/jpeg");
        assert_eq!(full.bytes.len(), jpeg_data.len());

        // サムネイル生成も成功すること
        let thumb = state
            .engine
            .get_thumbnail(snap.pages[0].source_id, 0, 200)
            .unwrap();
        assert_eq!(thumb.mime, "image/jpeg");
        assert!(!thumb.bytes.is_empty());

        // 回転して保存も正常に完了すること
        let pid = snap.pages[0].id.clone();
        state.rotate_pages(vec![pid], 90).unwrap();
        let out_path = tmp_dir.join("saved.tif");
        let saved = state
            .save_document(
                Some(out_path.to_string_lossy().into_owned()),
                ExportCompression::Deflate,
            )
            .unwrap();
        assert_eq!(saved.snapshot.pages[0].width, h);
        assert_eq!(saved.snapshot.pages[0].height, w);

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    /// 環境変数 TEST_OJPEG_PATH が指定されていれば実ファイルでのフル検証を実行
    #[test]
    fn test_real_ojpeg_file_if_provided() {
        let Ok(path_str) = std::env::var("TEST_OJPEG_PATH") else {
            return;
        };
        let state = AppState::new();
        let snap = state.open_files(vec![path_str]).unwrap();
        println!(
            "OPEN OK: {} pages, {}x{}, compression={}, elapsed={}ms",
            snap.pages.len(),
            snap.pages[0].width,
            snap.pages[0].height,
            snap.pages[0].compression,
            snap.open_elapsed_ms
        );
        let full = state
            .engine
            .get_full_page(snap.pages[0].source_id, 0)
            .unwrap();
        println!(
            "FULL OK: mime={}, bytes={}, decode_ms={}ms",
            full.mime,
            full.bytes.len(),
            full.decode_ms
        );
        let thumb = state
            .engine
            .get_thumbnail(snap.pages[0].source_id, 0, 360)
            .unwrap();
        println!(
            "THUMB OK: mime={}, bytes={}, decode_ms={}ms",
            thumb.mime,
            thumb.bytes.len(),
            thumb.decode_ms
        );
        let decoded = state
            .engine
            .decode_page_with_rotation(snap.pages[0].source_id, 0, 90)
            .unwrap();
        println!("ROTATE90 OK: {}x{}", decoded.width(), decoded.height());
        assert_eq!(decoded.width(), snap.pages[0].height);
        assert_eq!(decoded.height(), snap.pages[0].width);
    }
}
