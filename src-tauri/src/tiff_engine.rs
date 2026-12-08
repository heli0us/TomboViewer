use crate::ojpeg::{self, OjpegPageData};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType as PngCompression, FilterType as PngFilter, PngEncoder};
use image::imageops::FilterType;
use image::{DynamicImage, GrayImage, ImageBuffer, ImageEncoder, Luma, Rgb, RgbImage, Rgba, RgbaImage};
use lru::LruCache;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek, SeekFrom};
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tiff::decoder::{Decoder, DecodingResult, Limits};
use tiff::tags::{CompressionMethod, ResolutionUnit, Tag};
use tiff::ColorType;

/// TIFF1ページ分のメタデータ（画像本体をデコードせずIFDスキャンのみで高速取得）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawPageMeta {
    pub width: u32,
    pub height: u32,
    pub color_type: String,
    pub compression: String,
    pub bits_per_sample: u16,
    pub samples_per_pixel: u16,
    pub x_dpi: Option<f64>,
    pub y_dpi: Option<f64>,
    pub orientation: u16,
}

/// オンメモリ一括読み込みを行うファイルサイズ上限（64MB以下は1回のシーケンシャル読込で完結）
/// ネットワークドライブ(SMB)上でもランダムシーク往復ゼロ＋Windowsファイルロックゼロを実現
const IN_MEMORY_LIMIT_BYTES: u64 = 64 * 1024 * 1024;

/// オンメモリまたはディスクファイルから読む統合リーダー
enum SourceReader {
    Memory(Cursor<Arc<[u8]>>),
    File(BufReader<File>),
}

impl Read for SourceReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Self::Memory(c) => c.read(buf),
            Self::File(f) => f.read(buf),
        }
    }
}

impl Seek for SourceReader {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        match self {
            Self::Memory(c) => c.seek(pos),
            Self::File(f) => f.seek(pos),
        }
    }
}

/// 登録済みソースTIFFファイル（64MB以下オンメモリ一括読込＋デコーダープール＋OJPEG対応）
pub struct SourceFile {
    pub id: u64,
    pub path: PathBuf,
    pub file_name: String,
    pub file_size: u64,
    pub pages_meta: Vec<RawPageMeta>,
    /// 64MB以下のファイルはオンメモリ保持し、ネットワークI/O往復とファイルロックをゼロにする
    memory_data: Option<Arc<[u8]>>,
    /// ページごとの OJPEG (Compression=6) 情報（通常圧縮ページは None）
    ojpeg_pages: Vec<Option<OjpegPageData>>,
    /// IFDオフセットを内部保持したデコーダーを再利用するプール
    decoder_pool: Mutex<Vec<Decoder<SourceReader>>>,
}

impl SourceFile {
    /// TIFFファイルを開き、64MB以下なら一括読込して全IFDメタデータを高速スキャンする
    pub fn open(id: u64, path: PathBuf) -> Result<Self, String> {
        let metadata = std::fs::metadata(&path)
            .map_err(|e| format!("ファイル情報の取得に失敗しました ({}): {e}", path.display()))?;
        let file_size = metadata.len();
        let file_name = path
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "unknown.tiff".to_string());

        // 64MB以下は1回のシーケンシャル読み込みでメモリ展開（ネットワークドライブで圧倒的に速く安定）
        let memory_data: Option<Arc<[u8]>> = if file_size <= IN_MEMORY_LIMIT_BYTES {
            let bytes = std::fs::read(&path)
                .map_err(|e| format!("ファイルの読み込みに失敗しました ({}): {e}", path.display()))?;
            Some(Arc::from(bytes))
        } else {
            None
        };

        let make_reader = || -> Result<SourceReader, String> {
            if let Some(ref mem) = memory_data {
                Ok(SourceReader::Memory(Cursor::new(Arc::clone(mem))))
            } else {
                let file = File::open(&path)
                    .map_err(|e| format!("ファイルを開けませんでした ({}): {e}", path.display()))?;
                Ok(SourceReader::File(BufReader::with_capacity(256 * 1024, file)))
            }
        };

        // まずは自前IFDスキャナーで全ページを高速スキャン（OJPEG混在でも失敗しない）
        let scanned_res = if let Some(ref mem) = memory_data {
            ojpeg::scan_all_ifds_bytes(mem)
        } else {
            ojpeg::scan_all_ifds(&path)
        };

        if let Ok(scanned) = scanned_res {
            let has_ojpeg = scanned.iter().any(|p| p.ojpeg.is_some());
            let pages_meta: Vec<RawPageMeta> = scanned.iter().map(|p| p.meta.clone()).collect();
            let ojpeg_pages: Vec<Option<OjpegPageData>> =
                scanned.into_iter().map(|p| p.ojpeg).collect();

            // OJPEGを含まない通常TIFFなら、プール用デコーダーも事前オープンしておく
            let mut pool = Vec::new();
            if !has_ojpeg {
                if let Ok(reader) = make_reader() {
                    let mut limits = Limits::default();
                    limits.decoding_buffer_size = 512 * 1024 * 1024;
                    limits.intermediate_buffer_size = 512 * 1024 * 1024;
                    limits.ifd_value_size = 64 * 1024 * 1024;
                    if let Ok(dec) = Decoder::new(reader).map(|d| d.with_limits(limits)) {
                        pool.push(dec);
                    }
                }
            }

            return Ok(Self {
                id,
                path,
                file_name,
                file_size,
                pages_meta,
                memory_data,
                ojpeg_pages,
                decoder_pool: Mutex::new(pool),
            });
        }

        // フォールバック: tiffクレートの標準スキャン
        let reader = make_reader()?;

        let mut limits = Limits::default();
        limits.decoding_buffer_size = 512 * 1024 * 1024;
        limits.intermediate_buffer_size = 512 * 1024 * 1024;
        limits.ifd_value_size = 64 * 1024 * 1024;

        let mut decoder = Decoder::new(reader)
            .map_err(|e| format!("TIFFヘッダーの解析に失敗しました ({}): {e}", file_name))?
            .with_limits(limits);

        let mut pages_meta = Vec::new();
        let mut page_idx = 0usize;

        loop {
            let meta = extract_current_page_meta(&mut decoder)?;
            pages_meta.push(meta);
            page_idx += 1;

            if decoder.more_images() {
                if decoder.next_image().is_err() {
                    break;
                }
            } else {
                break;
            }
            if page_idx >= 100_000 {
                break;
            }
        }

        if pages_meta.is_empty() {
            return Err(format!("TIFF内に画像ページが見つかりません: {}", file_name));
        }

        let ojpeg_pages = vec![None; pages_meta.len()];
        Ok(Self {
            id,
            path,
            file_name,
            file_size,
            pages_meta,
            memory_data,
            ojpeg_pages,
            decoder_pool: Mutex::new(vec![decoder]),
        })
    }

    /// 指定ページが OJPEG の場合、生の標準JPEGストリームをゼロ再エンコードで直接取得
    pub fn try_extract_ojpeg_stream(&self, page_index: usize) -> Option<Result<Vec<u8>, String>> {
        let info = self.ojpeg_pages.get(page_index)?.as_ref()?;
        if let Some(ref mem) = self.memory_data {
            Some(ojpeg::extract_ojpeg_stream_bytes(mem, info))
        } else {
            Some(ojpeg::extract_ojpeg_stream(&self.path, info))
        }
    }

    /// プールからデコーダーを借り出す（空なら新規オープン）
    fn checkout_decoder(&self) -> Result<Decoder<SourceReader>, String> {
        if let Some(dec) = self.decoder_pool.lock().pop() {
            return Ok(dec);
        }
        let reader = if let Some(ref mem) = self.memory_data {
            SourceReader::Memory(Cursor::new(Arc::clone(mem)))
        } else {
            let file = File::open(&self.path)
                .map_err(|e| format!("ファイルを開けませんでした ({}): {e}", self.path.display()))?;
            SourceReader::File(BufReader::with_capacity(256 * 1024, file))
        };
        let mut limits = Limits::default();
        limits.decoding_buffer_size = 512 * 1024 * 1024;
        limits.intermediate_buffer_size = 512 * 1024 * 1024;
        limits.ifd_value_size = 64 * 1024 * 1024;
        Decoder::new(reader)
            .map(|d| d.with_limits(limits))
            .map_err(|e| format!("TIFFデコーダーの初期化に失敗しました: {e}"))
    }

    /// 使い終わったデコーダーをプールへ返却（最大6本まで保持）
    fn checkin_decoder(&self, dec: Decoder<SourceReader>) {
        let mut pool = self.decoder_pool.lock();
        if pool.len() < 6 {
            pool.push(dec);
        }
    }

    /// 指定ページを DynamicImage として高速デコード
    pub fn decode_page(&self, page_index: usize) -> Result<DynamicImage, String> {
        // Old-Style JPEG (Compression = 6) ページは専用デコーダーで高速展開
        if let Some(res) = self.try_extract_ojpeg_stream(page_index) {
            let jpeg_bytes = res?;
            return ojpeg::decode_jpeg_bytes(&jpeg_bytes);
        }

        let mut dec = self.checkout_decoder()?;
        let result = (|| -> Result<DynamicImage, String> {
            dec.seek_to_image(page_index)
                .map_err(|e| format!("ページ {} へのシークに失敗: {e}", page_index + 1))?;
            let (width, height) = dec
                .dimensions()
                .map_err(|e| format!("画像サイズの取得に失敗: {e}"))?;
            let color_type = dec
                .colortype()
                .map_err(|e| format!("カラータイプの取得に失敗: {e}"))?;

            // パレットカラーの場合は ColorMap タグを取得しておく
            let color_map = if matches!(color_type, ColorType::Palette(_)) {
                dec.get_tag_u16_vec(Tag::ColorMap).ok()
            } else {
                None
            };

            let decoded = dec
                .read_image()
                .map_err(|e| format!("ページ {} のデコードに失敗: {e}", page_index + 1))?;

            decoding_result_to_dynamic_image(width, height, color_type, decoded, color_map.as_deref())
        })();

        self.checkin_decoder(dec);
        result
    }
}

/// 現在のIFDからメタデータのみを抽出（画像データ自体は読まない）
fn extract_current_page_meta<R: std::io::Read + std::io::Seek>(
    decoder: &mut Decoder<R>,
) -> Result<RawPageMeta, String> {
    let (width, height) = decoder
        .dimensions()
        .map_err(|e| format!("ページ解像度の取得に失敗: {e}"))?;
    let ct = decoder
        .colortype()
        .map_err(|e| format!("カラータイプの取得に失敗: {e}"))?;

    let color_type_str = match ct {
        ColorType::Gray(1) => "モノクロ 1-bit".to_string(),
        ColorType::Gray(b) => format!("グレースケール {b}-bit"),
        ColorType::GrayA(b) => format!("グレースケール+Alpha {b}-bit"),
        ColorType::RGB(b) => format!("RGB {b}-bit"),
        ColorType::RGBA(b) => format!("RGBA {b}-bit"),
        ColorType::Palette(b) => format!("パレット {b}-bit"),
        ColorType::CMYK(b) => format!("CMYK {b}-bit"),
        ColorType::CMYKA(b) => format!("CMYKA {b}-bit"),
        ColorType::YCbCr(b) => format!("YCbCr {b}-bit"),
        ColorType::Lab(b) => format!("CIE Lab {b}-bit"),
        ColorType::Multiband {
            bit_depth,
            num_samples,
        } => format!("マルチバンド {num_samples}ch {bit_depth}-bit"),
        _ => format!("{ct:?}"),
    };

    let compression_str = match decoder.get_tag_u32(Tag::Compression) {
        Ok(code) => match CompressionMethod::from_u16(code as u16) {
            Some(CompressionMethod::None) => "非圧縮".to_string(),
            Some(CompressionMethod::Huffman) => "CCITT Huffman".to_string(),
            Some(CompressionMethod::Fax3) => "CCITT G3".to_string(),
            Some(CompressionMethod::Fax4) => "CCITT G4".to_string(),
            Some(CompressionMethod::LZW) => "LZW".to_string(),
            Some(CompressionMethod::JPEG) | Some(CompressionMethod::ModernJPEG) => "JPEG".to_string(),
            Some(CompressionMethod::Deflate) | Some(CompressionMethod::OldDeflate) => "Deflate".to_string(),
            Some(CompressionMethod::PackBits) => "PackBits".to_string(),
            Some(CompressionMethod::ZSTD) => "Zstd".to_string(),
            Some(other) => format!("{other:?}"),
            None => format!("Code({code})"),
        },
        Err(_) => "非圧縮".to_string(),
    };

    let res_unit = decoder
        .get_tag_u32(Tag::ResolutionUnit)
        .ok()
        .and_then(|v| ResolutionUnit::from_u16(v as u16))
        .unwrap_or(ResolutionUnit::Inch);

    let read_dpi = |tag: Tag, dec: &mut Decoder<R>| -> Option<f64> {
        let val = dec.get_tag_f64(tag).ok()?;
        if !val.is_finite() || val <= 0.0 {
            return None;
        }
        let dpi = match res_unit {
            ResolutionUnit::Centimeter => val * 2.54,
            ResolutionUnit::Inch => val,
            _ => val,
        };
        Some((dpi * 10.0).round() / 10.0)
    };

    let x_dpi = read_dpi(Tag::XResolution, decoder);
    let y_dpi = read_dpi(Tag::YResolution, decoder);

    let orientation = decoder.get_tag_u32(Tag::Orientation).unwrap_or(1) as u16;

    Ok(RawPageMeta {
        width,
        height,
        color_type: color_type_str,
        compression: compression_str,
        bits_per_sample: ct.bit_depth() as u16,
        samples_per_pixel: ct.num_samples(),
        x_dpi,
        y_dpi,
        orientation,
    })
}

/// TIFFデコード結果をあらゆる色空間・ビット深度から表示・編集可能な DynamicImage へ高速変換
fn decoding_result_to_dynamic_image(
    width: u32,
    height: u32,
    color_type: ColorType,
    decoded: DecodingResult,
    color_map: Option<&[u16]>,
) -> Result<DynamicImage, String> {
    let w = width as usize;
    let h = height as usize;
    let pixel_count = w
        .checked_mul(h)
        .ok_or_else(|| "画像サイズがオーバーフローしました".to_string())?;

    match (color_type, decoded) {
        // 1-bit モノクロ2値（FAX / CCITT G3/G4 / スキャン文書で最頻出）
        (ColorType::Gray(1), DecodingResult::U8(buf)) => {
            let mut out = vec![0u8; pixel_count];
            let row_bytes = (w + 7) / 8;
            if buf.len() >= row_bytes * h {
                for y in 0..h {
                    let src_row = &buf[y * row_bytes..(y + 1) * row_bytes];
                    let dst_row = &mut out[y * w..(y + 1) * w];
                    let full_bytes = w / 8;
                    for bx in 0..full_bytes {
                        let byte = src_row[bx];
                        let base = bx * 8;
                        dst_row[base] = if (byte & 0x80) != 0 { 255 } else { 0 };
                        dst_row[base + 1] = if (byte & 0x40) != 0 { 255 } else { 0 };
                        dst_row[base + 2] = if (byte & 0x20) != 0 { 255 } else { 0 };
                        dst_row[base + 3] = if (byte & 0x10) != 0 { 255 } else { 0 };
                        dst_row[base + 4] = if (byte & 0x08) != 0 { 255 } else { 0 };
                        dst_row[base + 5] = if (byte & 0x04) != 0 { 255 } else { 0 };
                        dst_row[base + 6] = if (byte & 0x02) != 0 { 255 } else { 0 };
                        dst_row[base + 7] = if (byte & 0x01) != 0 { 255 } else { 0 };
                    }
                    let rem = w % 8;
                    if rem > 0 {
                        let byte = src_row[full_bytes];
                        let base = full_bytes * 8;
                        for bit in 0..rem {
                            dst_row[base + bit] = if (byte & (0x80 >> bit)) != 0 { 255 } else { 0 };
                        }
                    }
                }
            } else {
                // 既に1バイト/ピクセルで展開されている場合へのフォールバック
                for (dst, &src) in out.iter_mut().zip(buf.iter()) {
                    *dst = if src != 0 { 255 } else { 0 };
                }
            }
            let img = GrayImage::from_raw(width, height, out)
                .ok_or_else(|| "1-bit画像の構築に失敗しました".to_string())?;
            Ok(DynamicImage::ImageLuma8(img))
        }

        // 2-bit / 4-bit グレースケール
        (ColorType::Gray(bits @ (2 | 4)), DecodingResult::U8(buf)) => {
            let mut out = vec![0u8; pixel_count];
            let ppb = (8 / bits) as usize;
            let row_bytes = (w + ppb - 1) / ppb;
            let mask = (1u8 << bits) - 1;
            let scale = 255u16 / (mask as u16);
            if buf.len() >= row_bytes * h {
                for y in 0..h {
                    let src_row = &buf[y * row_bytes..(y + 1) * row_bytes];
                    let dst_row = &mut out[y * w..(y + 1) * w];
                    for x in 0..w {
                        let byte = src_row[x / ppb];
                        let shift = 8 - bits as usize - (x % ppb) * bits as usize;
                        let val = (byte >> shift) & mask;
                        dst_row[x] = (val as u16 * scale) as u8;
                    }
                }
            }
            let img = GrayImage::from_raw(width, height, out)
                .ok_or_else(|| "低ビットグレースケール画像の構築に失敗しました".to_string())?;
            Ok(DynamicImage::ImageLuma8(img))
        }

        // 8-bit グレースケール
        (ColorType::Gray(8), DecodingResult::U8(mut buf)) => {
            buf.truncate(pixel_count);
            let img = GrayImage::from_raw(width, height, buf)
                .ok_or_else(|| "Gray8画像の構築に失敗しました".to_string())?;
            Ok(DynamicImage::ImageLuma8(img))
        }

        // 16-bit グレースケール
        (ColorType::Gray(16), DecodingResult::U16(buf)) => {
            let out: Vec<u8> = buf.into_iter().take(pixel_count).map(|v| (v >> 8) as u8).collect();
            let img = GrayImage::from_raw(width, height, out)
                .ok_or_else(|| "Gray16画像の変換に失敗しました".to_string())?;
            Ok(DynamicImage::ImageLuma8(img))
        }

        // 8-bit GrayA
        (ColorType::GrayA(8), DecodingResult::U8(buf)) => {
            let mut out = Vec::with_capacity(pixel_count * 4);
            for chunk in buf.chunks_exact(2).take(pixel_count) {
                let g = chunk[0];
                let a = chunk[1];
                out.extend_from_slice(&[g, g, g, a]);
            }
            let img = RgbaImage::from_raw(width, height, out)
                .ok_or_else(|| "GrayA8画像の構築に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgba8(img))
        }

        // 8-bit RGB
        (ColorType::RGB(8), DecodingResult::U8(mut buf)) => {
            buf.truncate(pixel_count * 3);
            let img = RgbImage::from_raw(width, height, buf)
                .ok_or_else(|| "RGB8画像の構築に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgb8(img))
        }

        // 16-bit RGB
        (ColorType::RGB(16), DecodingResult::U16(buf)) => {
            let out: Vec<u8> = buf
                .into_iter()
                .take(pixel_count * 3)
                .map(|v| (v >> 8) as u8)
                .collect();
            let img = RgbImage::from_raw(width, height, out)
                .ok_or_else(|| "RGB16画像の変換に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgb8(img))
        }

        // 8-bit RGBA
        (ColorType::RGBA(8), DecodingResult::U8(mut buf)) => {
            buf.truncate(pixel_count * 4);
            let img = RgbaImage::from_raw(width, height, buf)
                .ok_or_else(|| "RGBA8画像の構築に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgba8(img))
        }

        // 16-bit RGBA
        (ColorType::RGBA(16), DecodingResult::U16(buf)) => {
            let out: Vec<u8> = buf
                .into_iter()
                .take(pixel_count * 4)
                .map(|v| (v >> 8) as u8)
                .collect();
            let img = RgbaImage::from_raw(width, height, out)
                .ok_or_else(|| "RGBA16画像の変換に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgba8(img))
        }

        // 8-bit CMYK -> RGB8 変換
        (ColorType::CMYK(8), DecodingResult::U8(buf)) => {
            let mut out = Vec::with_capacity(pixel_count * 3);
            for cmyk in buf.chunks_exact(4).take(pixel_count) {
                let c = cmyk[0] as u32;
                let m = cmyk[1] as u32;
                let y = cmyk[2] as u32;
                let k = cmyk[3] as u32;
                let inv_k = 255 - k;
                let r = ((255 - c) * inv_k / 255) as u8;
                let g = ((255 - m) * inv_k / 255) as u8;
                let b = ((255 - y) * inv_k / 255) as u8;
                out.extend_from_slice(&[r, g, b]);
            }
            let img = RgbImage::from_raw(width, height, out)
                .ok_or_else(|| "CMYK8画像の変換に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgb8(img))
        }

        // 16-bit CMYK -> RGB8 変換
        (ColorType::CMYK(16), DecodingResult::U16(buf)) => {
            let mut out = Vec::with_capacity(pixel_count * 3);
            for cmyk in buf.chunks_exact(4).take(pixel_count) {
                let c = (cmyk[0] >> 8) as u32;
                let m = (cmyk[1] >> 8) as u32;
                let y = (cmyk[2] >> 8) as u32;
                let k = (cmyk[3] >> 8) as u32;
                let inv_k = 255 - k;
                let r = ((255 - c) * inv_k / 255) as u8;
                let g = ((255 - m) * inv_k / 255) as u8;
                let b = ((255 - y) * inv_k / 255) as u8;
                out.extend_from_slice(&[r, g, b]);
            }
            let img = RgbImage::from_raw(width, height, out)
                .ok_or_else(|| "CMYK16画像の変換に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgb8(img))
        }

        // パレットカラー（1/4/8-bit）
        (ColorType::Palette(bits), DecodingResult::U8(buf)) => {
            let indices: Vec<usize> = if bits == 8 {
                buf.into_iter().take(pixel_count).map(|v| v as usize).collect()
            } else if bits == 4 || bits == 2 || bits == 1 {
                let mut idxs = Vec::with_capacity(pixel_count);
                let ppb = (8 / bits) as usize;
                let row_bytes = (w + ppb - 1) / ppb;
                let mask = (1u8 << bits) - 1;
                for y in 0..h {
                    if (y + 1) * row_bytes > buf.len() {
                        break;
                    }
                    let src_row = &buf[y * row_bytes..(y + 1) * row_bytes];
                    for x in 0..w {
                        let byte = src_row[x / ppb];
                        let shift = 8 - bits as usize - (x % ppb) * bits as usize;
                        idxs.push(((byte >> shift) & mask) as usize);
                    }
                }
                idxs
            } else {
                return Err(format!("未対応のパレットビット深度: {bits}"));
            };

            let mut out = Vec::with_capacity(pixel_count * 3);
            if let Some(cmap) = color_map {
                let n = cmap.len() / 3;
                for idx in indices {
                    let i = idx.min(n.saturating_sub(1));
                    let r = (cmap[i] >> 8) as u8;
                    let g = (cmap[n + i] >> 8) as u8;
                    let b = (cmap[2 * n + i] >> 8) as u8;
                    out.extend_from_slice(&[r, g, b]);
                }
            } else {
                for idx in indices {
                    let g = (idx.min(255)) as u8;
                    out.extend_from_slice(&[g, g, g]);
                }
            }
            let img = RgbImage::from_raw(width, height, out)
                .ok_or_else(|| "パレット画像の変換に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgb8(img))
        }

        // YCbCr 8-bit
        (ColorType::YCbCr(8), DecodingResult::U8(buf)) => {
            let mut out = Vec::with_capacity(pixel_count * 3);
            for ycbcr in buf.chunks_exact(3).take(pixel_count) {
                let y = ycbcr[0] as f32;
                let cb = ycbcr[1] as f32 - 128.0;
                let cr = ycbcr[2] as f32 - 128.0;
                let r = (y + 1.402 * cr).clamp(0.0, 255.0) as u8;
                let g = (y - 0.344136 * cb - 0.714136 * cr).clamp(0.0, 255.0) as u8;
                let b = (y + 1.772 * cb).clamp(0.0, 255.0) as u8;
                out.extend_from_slice(&[r, g, b]);
            }
            let img = RgbImage::from_raw(width, height, out)
                .ok_or_else(|| "YCbCr8画像の変換に失敗しました".to_string())?;
            Ok(DynamicImage::ImageRgb8(img))
        }

        // F32 グレースケール等の汎用フォールバック
        (ColorType::Gray(32), DecodingResult::F32(buf)) => {
            let mut min_v = f32::INFINITY;
            let mut max_v = f32::NEG_INFINITY;
            for &v in buf.iter().take(pixel_count) {
                if v.is_finite() {
                    min_v = min_v.min(v);
                    max_v = max_v.max(v);
                }
            }
            let range = (max_v - min_v).max(1e-6);
            let out: Vec<u8> = buf
                .into_iter()
                .take(pixel_count)
                .map(|v| {
                    if v.is_finite() {
                        (((v - min_v) / range) * 255.0).clamp(0.0, 255.0) as u8
                    } else {
                        0
                    }
                })
                .collect();
            let img = GrayImage::from_raw(width, height, out)
                .ok_or_else(|| "Gray32F画像の変換に失敗しました".to_string())?;
            Ok(DynamicImage::ImageLuma8(img))
        }

        // その他 U8 汎用フォールバック
        (ct, DecodingResult::U8(buf)) => {
            let samples = ct.num_samples() as usize;
            if samples >= 3 && buf.len() >= pixel_count * samples {
                let mut out = Vec::with_capacity(pixel_count * 3);
                for chunk in buf.chunks_exact(samples).take(pixel_count) {
                    out.extend_from_slice(&[chunk[0], chunk[1], chunk[2]]);
                }
                let img = RgbImage::from_raw(width, height, out)
                    .ok_or_else(|| format!("未対応フォーマット {ct:?} の変換に失敗"))?;
                Ok(DynamicImage::ImageRgb8(img))
            } else if samples == 1 && buf.len() >= pixel_count {
                let img = ImageBuffer::<Luma<u8>, Vec<u8>>::from_raw(
                    width,
                    height,
                    buf[..pixel_count].to_vec(),
                )
                .ok_or_else(|| format!("未対応フォーマット {ct:?} の変換に失敗"))?;
                Ok(DynamicImage::ImageLuma8(img))
            } else {
                Err(format!("未対応のTIFFカラー形式です: {ct:?}"))
            }
        }

        (ct, _) => Err(format!("未対応のTIFFカラー形式またはサンプル型です: {ct:?}")),
    }
}

/// 表示用フル解像度画像を高速エンコード（Fast PNG: 無劣化かつ爆速）
fn encode_fast_png(img: &DynamicImage) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::with_capacity(256 * 1024);
    let encoder = PngEncoder::new_with_quality(&mut bytes, PngCompression::Fast, PngFilter::NoFilter);
    match img {
        DynamicImage::ImageLuma8(g) => encoder
            .write_image(g.as_raw(), g.width(), g.height(), image::ExtendedColorType::L8)
            .map_err(|e| format!("PNGエンコード失敗: {e}"))?,
        DynamicImage::ImageRgb8(rgb) => encoder
            .write_image(rgb.as_raw(), rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
            .map_err(|e| format!("PNGエンコード失敗: {e}"))?,
        DynamicImage::ImageRgba8(rgba) => encoder
            .write_image(rgba.as_raw(), rgba.width(), rgba.height(), image::ExtendedColorType::Rgba8)
            .map_err(|e| format!("PNGエンコード失敗: {e}"))?,
        other => {
            let rgb = other.to_rgb8();
            encoder
                .write_image(rgb.as_raw(), rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
                .map_err(|e| format!("PNGエンコード失敗: {e}"))?;
        }
    }
    Ok(bytes)
}

/// サムネイルを超高速縮小＋JPEGエンコード（転送量極小・高速デコード）
fn encode_thumbnail(img: &DynamicImage, max_dim: u32) -> Result<(Vec<u8>, &'static str), String> {
    let (w, h) = (img.width(), img.height());
    let resized = if w > max_dim || h > max_dim {
        // 非常に大きい画像の場合はまず最近傍で2倍程度まで粗く落としてからTriangle縮小すると劇的に速い
        let stage1 = if w > max_dim * 4 || h > max_dim * 4 {
            img.resize(max_dim * 2, max_dim * 2, FilterType::Nearest)
        } else {
            img.clone()
        };
        stage1.resize(max_dim, max_dim, FilterType::Triangle)
    } else {
        img.clone()
    };

    let mut bytes = Vec::with_capacity(16 * 1024);
    match resized {
        DynamicImage::ImageLuma8(g) => {
            // グレースケール・モノクロ文書は軽量JPEG(品質84)でクッキリ＆極小サイズ
            let mut enc = JpegEncoder::new_with_quality(&mut bytes, 84);
            enc.encode(g.as_raw(), g.width(), g.height(), image::ExtendedColorType::L8)
                .map_err(|e| format!("サムネイルJPEGエンコード失敗: {e}"))?;
            Ok((bytes, "image/jpeg"))
        }
        other => {
            let rgb = other.to_rgb8();
            let mut enc = JpegEncoder::new_with_quality(&mut bytes, 84);
            enc.encode(rgb.as_raw(), rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
                .map_err(|e| format!("サムネイルJPEGエンコード失敗: {e}"))?;
            Ok((bytes, "image/jpeg"))
        }
    }
}

/// レンダリング結果（プロトコル応答用）
pub struct RenderedAsset {
    pub bytes: Arc<Vec<u8>>,
    pub mime: &'static str,
    pub decode_ms: u64,
    pub cache_hit: bool,
}

/// キャッシュ統計情報
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub full_cached_pages: usize,
    pub thumb_cached_pages: usize,
    pub full_cache_bytes: usize,
}

/// 超高速マルチページTIFFエンジン（ソース管理・LRUキャッシュ・並列先読み）
pub struct TiffEngine {
    next_source_id: AtomicU64,
    sources: Mutex<HashMap<u64, Arc<SourceFile>>>,
    /// フル解像度表示キャッシュ: (source_id, page_index) -> (Arc<Vec<u8>>, mime)
    full_cache: Mutex<LruCache<(u64, usize), (Arc<Vec<u8>>, &'static str)>>,
    /// サムネイルキャッシュ: (source_id, page_index, max_dim) -> (Arc<Vec<u8>>, mime)
    thumb_cache: Mutex<LruCache<(u64, usize, u32), (Arc<Vec<u8>>, &'static str)>>,
    /// 先読み重複実行防止セット
    prefetch_in_flight: Mutex<HashSet<(u64, usize)>>,
}

impl TiffEngine {
    pub fn new() -> Self {
        Self {
            next_source_id: AtomicU64::new(1),
            sources: Mutex::new(HashMap::new()),
            // フル解像度は最大48ページをメモリ常駐（前後のページめくりが0msになる）
            full_cache: Mutex::new(LruCache::new(NonZeroUsize::new(48).unwrap())),
            // サムネイルは1枚約8〜15KBなので最大2000ページをメモリ常駐
            thumb_cache: Mutex::new(LruCache::new(NonZeroUsize::new(2000).unwrap())),
            prefetch_in_flight: Mutex::new(HashSet::new()),
        }
    }

    /// 新しいソースTIFFファイルを登録（IFDスキャンのみで数ms）
    pub fn register_source(&self, path: &Path) -> Result<Arc<SourceFile>, String> {
        let id = self.next_source_id.fetch_add(1, Ordering::Relaxed);
        let source = Arc::new(SourceFile::open(id, path.to_path_buf())?);
        self.sources.lock().insert(id, Arc::clone(&source));
        Ok(source)
    }

    /// 登録済みソースを取得
    pub fn get_source(&self, source_id: u64) -> Option<Arc<SourceFile>> {
        self.sources.lock().get(&source_id).cloned()
    }

    /// 不要になったソースとキャッシュを解放
    pub fn retain_sources(&self, active_ids: &HashSet<u64>) {
        self.sources.lock().retain(|id, _| active_ids.contains(id));
    }

    /// 特定ソースのキャッシュを破棄（上書き保存時など）
    pub fn invalidate_all_cache(&self) {
        self.full_cache.lock().clear();
        self.thumb_cache.lock().clear();
    }

    /// フル解像度ページを取得（キャッシュヒット時は <0.1ms、OJPEGはゼロ再エンコードで数ms）
    pub fn get_full_page(&self, source_id: u64, page_index: usize) -> Result<RenderedAsset, String> {
        let start = Instant::now();
        let key = (source_id, page_index);
        if let Some((cached, mime)) = self.full_cache.lock().get(&key).cloned() {
            return Ok(RenderedAsset {
                bytes: cached,
                mime,
                decode_ms: start.elapsed().as_millis() as u64,
                cache_hit: true,
            });
        }

        let source = self
            .get_source(source_id)
            .ok_or_else(|| format!("ソースID {source_id} が見つかりません"))?;

        // OJPEG ページは生JPEGストリームをそのまま高速配信（巨大図面でも再エンコード0ms・省メモリ！）
        if let Some(Ok(jpeg_bytes)) = source.try_extract_ojpeg_stream(page_index) {
            let arc_bytes = Arc::new(jpeg_bytes);
            self.full_cache
                .lock()
                .put(key, (Arc::clone(&arc_bytes), "image/jpeg"));
            return Ok(RenderedAsset {
                bytes: arc_bytes,
                mime: "image/jpeg",
                decode_ms: start.elapsed().as_millis() as u64,
                cache_hit: false,
            });
        }

        let img = source.decode_page(page_index)?;
        let encoded = Arc::new(encode_fast_png(&img)?);

        // ついでにサムネイルも未キャッシュならこの場で生成しておくと一石二鳥
        let thumb_key = (source_id, page_index, 360);
        let need_thumb = !self.thumb_cache.lock().contains(&thumb_key);
        if need_thumb {
            if let Ok((t_bytes, t_mime)) = encode_thumbnail(&img, 360) {
                self.thumb_cache
                    .lock()
                    .put(thumb_key, (Arc::new(t_bytes), t_mime));
            }
        }

        self.full_cache
            .lock()
            .put(key, (Arc::clone(&encoded), "image/png"));

        Ok(RenderedAsset {
            bytes: encoded,
            mime: "image/png",
            decode_ms: start.elapsed().as_millis() as u64,
            cache_hit: false,
        })
    }

    /// 回転を焼き込んだフル解像度PNGを取得（印刷・PDF出力向け。回転0°時は既存キャッシュを即利用）
    pub fn get_full_page_rotated(
        &self,
        source_id: u64,
        page_index: usize,
        rotation: u16,
    ) -> Result<RenderedAsset, String> {
        let norm = (rotation % 360) / 90 * 90;
        if norm == 0 {
            return self.get_full_page(source_id, page_index);
        }
        let start = Instant::now();
        let img = self.decode_page_with_rotation(source_id, page_index, norm)?;
        let encoded = Arc::new(encode_fast_png(&img)?);
        Ok(RenderedAsset {
            bytes: encoded,
            mime: "image/png",
            decode_ms: start.elapsed().as_millis() as u64,
            cache_hit: false,
        })
    }

    /// サムネイルを取得（キャッシュヒット時は <0.1ms）
    pub fn get_thumbnail(
        &self,
        source_id: u64,
        page_index: usize,
        max_dim: u32,
    ) -> Result<RenderedAsset, String> {
        let start = Instant::now();
        let norm_dim = max_dim.clamp(120, 640);
        let key = (source_id, page_index, norm_dim);
        if let Some((cached, mime)) = self.thumb_cache.lock().get(&key).cloned() {
            return Ok(RenderedAsset {
                bytes: cached,
                mime,
                decode_ms: start.elapsed().as_millis() as u64,
                cache_hit: true,
            });
        }

        let source = self
            .get_source(source_id)
            .ok_or_else(|| format!("ソースID {source_id} が見つかりません"))?;

        let img = source.decode_page(page_index)?;
        let (bytes, mime) = encode_thumbnail(&img, norm_dim)?;
        let arc_bytes = Arc::new(bytes);

        self.thumb_cache
            .lock()
            .put(key, (Arc::clone(&arc_bytes), mime));

        Ok(RenderedAsset {
            bytes: arc_bytes,
            mime,
            decode_ms: start.elapsed().as_millis() as u64,
            cache_hit: false,
        })
    }

    /// 指定ページ群をバックグラウンドの rayon スレッドプールで並列先読みする
    pub fn prefetch_pages(self: &Arc<Self>, targets: Vec<(u64, usize)>) {
        for (source_id, page_index) in targets {
            let key = (source_id, page_index);
            if self.full_cache.lock().contains(&key) {
                continue;
            }
            {
                let mut inflight = self.prefetch_in_flight.lock();
                if !inflight.insert(key) {
                    continue;
                }
            }

            let engine = Arc::clone(self);
            rayon::spawn(move || {
                let _ = engine.get_full_page(source_id, page_index);
                engine.prefetch_in_flight.lock().remove(&key);
            });
        }
    }

    /// 回転を適用した生 DynamicImage を返す（TIFF書き出し用）
    pub fn decode_page_with_rotation(
        &self,
        source_id: u64,
        page_index: usize,
        rotation: u16,
    ) -> Result<DynamicImage, String> {
        let source = self
            .get_source(source_id)
            .ok_or_else(|| format!("ソースID {source_id} が見つかりません"))?;
        let img = source.decode_page(page_index)?;
        Ok(match rotation % 360 {
            90 => img.rotate90(),
            180 => img.rotate180(),
            270 => img.rotate270(),
            _ => img,
        })
    }

    pub fn stats(&self) -> CacheStats {
        let full = self.full_cache.lock();
        let thumb = self.thumb_cache.lock();
        let full_bytes: usize = full.iter().map(|(_, (v, _))| v.len()).sum();
        CacheStats {
            full_cached_pages: full.len(),
            thumb_cached_pages: thumb.len(),
            full_cache_bytes: full_bytes,
        }
    }
}

/// RGBA/RGB/Gray 以外の変換も含めて安全に画像を生成する補助（テスト用）
#[allow(dead_code)]
pub fn make_solid_rgb(w: u32, h: u32, color: [u8; 3]) -> DynamicImage {
    let img = RgbImage::from_pixel(w, h, Rgb(color));
    DynamicImage::ImageRgb8(img)
}

#[allow(dead_code)]
pub fn make_solid_rgba(w: u32, h: u32, color: [u8; 4]) -> DynamicImage {
    let img = RgbaImage::from_pixel(w, h, Rgba(color));
    DynamicImage::ImageRgba8(img)
}
