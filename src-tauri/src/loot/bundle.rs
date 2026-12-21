//! PoE2 loose Bundles2 format. Only the two BaseItemTypes records are resolved.
//! Layout: https://github.com/poe-tool-dev/ggpk.discussion/wiki/Bundle-scheme
use anyhow::{ensure, Context, Result};
use std::{fs, path::Path};

const CHUNK: usize = 0x40000;
// Murmur64A identifiers of data/balance/[simplified chinese/]baseitemtypes.datc64.
pub const EN: u64 = 0xd5a0434b85f3bd17;
pub const CN: u64 = 0xae6426bb7133b6d8;

fn bytes<const N: usize>(data: &[u8], at: usize) -> Result<[u8; N]> {
    data.get(at..)
        .and_then(|s| s.get(..N))
        .context("资源数据越界")?
        .try_into()
        .context("资源字段长度无效")
}

pub fn number(data: &[u8], at: usize) -> Result<usize> {
    Ok(u32::from_le_bytes(bytes(data, at)?) as usize)
}

pub fn reference(data: &[u8], at: usize) -> Result<u64> {
    Ok(u64::from_le_bytes(bytes(data, at)?))
}

fn put(data: &mut [u8], at: usize, value: usize) {
    data[at..at + 4].copy_from_slice(&(value as u32).to_le_bytes());
}

pub fn read(path: &Path, max: u64) -> Result<Vec<u8>> {
    let meta = fs::symlink_metadata(path).with_context(|| format!("找不到 {}", path.display()))?;
    ensure!(
        meta.is_file() && meta.len() <= max,
        "不支持的文件或文件过大"
    );
    Ok(fs::read(path)?)
}

pub struct Bundle {
    pub(super) encoded: Vec<u8>,
    pub data: Vec<u8>,
}

impl Bundle {
    pub fn unpack(encoded: Vec<u8>, max: usize) -> Result<Self> {
        let len = number(&encoded, 0)?;
        let size = number(&encoded, 4)?;
        let blocks = number(&encoded, 36)?;
        let start = 60 + 4 * blocks;
        ensure!(
            len > 0
                && len <= max
                && blocks == len.div_ceil(CHUNK)
                && number(&encoded, 40)? == CHUNK
                && number(&encoded, 8)? == start - 12
                && start + size == encoded.len()
                && reference(&encoded, 20)? == len as u64
                && reference(&encoded, 28)? == size as u64,
            "不支持的资源包头，未写入"
        );
        let mut data = vec![0; len];
        let mut decoder = oozextract::Extractor::new();
        let mut pos = start;
        for (i, chunk) in data.chunks_mut(CHUNK).enumerate() {
            let end = pos + number(&encoded, 60 + i * 4)?;
            let src = encoded.get(pos..end).context("资源块不完整")?;
            let decoded = decoder
                .read_from_slice(src, chunk)
                .map_err(|_| anyhow::anyhow!("资源解压失败"))?;
            ensure!(decoded == chunk.len(), "资源块大小不符");
            pos = end;
        }
        ensure!(pos == encoded.len(), "资源包末尾异常");
        Ok(Self { encoded, data })
    }

    // Keep untouched compressed blocks byte-for-byte. Changed chunks are stored as
    // independent uncompressed blocks, so no third-party compressor DLL is needed.
    pub fn encode(&self, updated: &[u8]) -> Vec<u8> {
        let count = updated.len().div_ceil(CHUNK);
        let head = 60 + 4 * count;
        let mut out = Vec::with_capacity(head + updated.len() + 2 * count);
        out.extend_from_slice(&self.encoded[..60]);
        out.resize(head, 0);
        let mut pos = 60 + 4 * self.data.len().div_ceil(CHUNK);
        for (i, chunk) in updated.chunks(CHUNK).enumerate() {
            let start = out.len();
            let field = 60 + i * 4;
            let offset = i * CHUNK;
            let end = if offset < self.data.len() {
                pos + u32::from_le_bytes(self.encoded[field..field + 4].try_into().unwrap())
                    as usize
            } else {
                pos
            };
            if self.data.get(offset..(offset + CHUNK).min(self.data.len())) == Some(chunk) {
                out.extend_from_slice(&self.encoded[pos..end]);
            } else {
                out.extend_from_slice(&[0xcc, 0x06]);
                out.extend_from_slice(chunk);
            }
            let size = out.len() - start;
            put(&mut out, field, size);
            pos = end;
        }
        let payload = out.len() - head;
        for (at, value) in [
            (0, updated.len()),
            (4, payload),
            (8, head - 12),
            (20, updated.len()),
            (28, payload),
            (36, count),
        ] {
            put(&mut out, at, value);
        }
        out
    }
}

pub struct Record {
    pub name: String,
    pub offset: usize,
    pub size: usize,
    total: usize,
    name_at: usize,
    record_at: usize,
}

impl Record {
    pub fn locate(index: &[u8], id: u64) -> Result<Self> {
        let n = number(index, 0)?;
        ensure!(n <= 200_000, "资源目录格式异常");
        let mut bundles = Vec::with_capacity(n);
        let mut p = 4;
        for _ in 0..n {
            let len = number(index, p)?;
            ensure!((1..=1024).contains(&len), "资源目录名称异常");
            bundles.push((p + 4, len));
            p += 8 + len;
        }
        let count = number(index, p)?;
        let start = p + 4;
        let entries = index
            .get(start..start + count * 20)
            .context("资源目录不完整")?;
        let key = id.to_le_bytes();
        let mut matches = entries
            .chunks_exact(20)
            .enumerate()
            .filter(|(_, r)| r[..8] == key);
        let (i, record) = matches.next().context("找不到国服物品名称表")?;
        ensure!(matches.next().is_none(), "重复的名称表");
        let (at, len) = *bundles.get(number(record, 8)?).context("资源包索引无效")?;
        let name = std::str::from_utf8(&index[at..at + len])?;
        ensure!(
            name.split('/').all(|part| !part.is_empty()
                && !part.starts_with('.')
                && part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))),
            "资源包路径不安全"
        );
        let total = number(index, at + len)?;
        let offset = number(record, 12)?;
        let size = number(record, 16)?;
        ensure!(
            offset + size <= total && total <= 64_000_000,
            "名称表范围不受支持"
        );
        Ok(Self {
            name: name.to_owned(),
            offset,
            size,
            total,
            name_at: at,
            record_at: start + i * 20,
        })
    }

    pub fn load(&self, root: &Path) -> Result<Bundle> {
        let path = root.join(format!("{}.bundle.bin", self.name));
        ensure!(
            path.canonicalize()?.starts_with(root.canonicalize()?),
            "资源路径超出游戏目录"
        );
        let b = Bundle::unpack(read(&path, 70_000_000)?, 64_000_000)?;
        ensure!(b.data.len() == self.total, "资源包与游戏索引不匹配");
        Ok(b)
    }

    pub fn table<'a>(&self, b: &'a Bundle) -> &'a [u8] {
        &b.data[self.offset..self.offset + self.size]
    }

    // Redirect one bundle to a same-length name. Other files keep their offsets
    // in the copy; the original bundle on disk is never overwritten.
    pub fn redirect(&self, index: &mut [u8], name: &str, size: usize) -> Result<()> {
        ensure!(
            name.len() == self.name.len() && self.total + size <= 64_000_000,
            "价签资源大小无效"
        );
        index[self.name_at..self.name_at + name.len()].copy_from_slice(name.as_bytes());
        put(index, self.name_at + name.len(), self.total + size);
        put(index, self.record_at + 12, self.total);
        put(index, self.record_at + 16, size);
        Ok(())
    }
}
