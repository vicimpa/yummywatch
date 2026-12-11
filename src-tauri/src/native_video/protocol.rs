use crate::backend::Backend;
use std::{
    collections::HashMap,
    ffi::{c_char, c_int, c_void, CStr, CString},
    ptr, slice,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, LazyLock, Mutex, OnceLock, Weak,
    },
    time::Duration,
};
use tauri::http::{header, Request, Response, StatusCode};
use url::Url;

const MEDIA_ROOT: &str = "yumiwatch://media";
const CHUNK_SIZE: i64 = 8 * 1024 * 1024;
static BACKEND: OnceLock<Backend> = OnceLock::new();
static PLAYBACK: LazyLock<Mutex<HashMap<String, Weak<ReadState>>>> = LazyLock::new(Mutex::default);

struct ReadState {
    root: String,
    failed: AtomicBool,
}

pub(super) struct PlaybackTransport {
    key: String,
    state: Arc<ReadState>,
}

impl PlaybackTransport {
    pub(super) fn track(url: &CStr) -> Option<(CString, Self)> {
        let path = url.to_str().ok()?.strip_prefix(MEDIA_ROOT)?;
        let (root, _) = path.rsplit_once('/')?;
        let key = crate::alloha::token();
        let scoped = CString::new(format!("{MEDIA_ROOT}.{key}{path}")).ok()?;
        let state = Arc::new(ReadState {
            root: root.into(),
            failed: AtomicBool::new(false),
        });
        PLAYBACK
            .lock()
            .unwrap()
            .insert(key.clone(), Arc::downgrade(&state));
        Some((scoped, Self { key, state }))
    }

    pub(super) fn failed(&self) -> bool {
        self.state.failed.load(Ordering::Acquire)
    }
}

impl Drop for PlaybackTransport {
    fn drop(&mut self) {
        PLAYBACK.lock().unwrap().remove(&self.key);
    }
}

pub(super) fn init(backend: &Backend) {
    BACKEND.get_or_init(|| backend.clone());
}

pub(super) fn url(raw: &str, extension: &str) -> Result<CString, String> {
    let url = Url::parse(raw).map_err(|_| "Некорректный адрес видео.")?;
    let host = url.host_str().unwrap_or_default();
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return Err("Некорректный адрес видео.".into());
    }
    let value = match (url.scheme(), host) {
        ("yumiwatch-media", "localhost") | ("http" | "https", "yumiwatch-media.localhost") => {
            let saved = crate::downloads::route(url.path()).is_some();
            if (!saved && !resource_path(url.path()))
                || url.query().is_some()
                || url.fragment().is_some()
            {
                return Err("Некорректный ресурс видеопотока.".into());
            }
            if saved {
                format!("{MEDIA_ROOT}{}", url.path())
            } else {
                format!("{MEDIA_ROOT}{}.{extension}", url.path())
            }
        }
        ("https", host) if !host.is_empty() => url.into(),
        _ => return Err("Некорректный адрес видео.".into()),
    };
    CString::new(value).map_err(|_| "Некорректный адрес видео.".into())
}

fn resource_path(path: &str) -> bool {
    let mut parts = path.strip_prefix('/').unwrap_or("").split('/');
    matches!(parts.next(), Some("media" | "alloha"))
        && (0..2).all(|_| {
            parts.next().is_some_and(|part| {
                part.len() == 32
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            })
        })
        && parts.next().is_none()
}

struct Chunk {
    start: i64,
    length: i64,
    data: Vec<u8>,
}

impl Chunk {
    fn from_response(position: i64, response: Response<Vec<u8>>) -> Option<Self> {
        let (parts, data) = response.into_parts();
        let size = i64::try_from(data.len()).ok()?;
        let (start, length) = match parts.status {
            StatusCode::OK if size > position => (0, size),
            StatusCode::PARTIAL_CONTENT => {
                let (range, length) = parts
                    .headers
                    .get(header::CONTENT_RANGE)?
                    .to_str()
                    .ok()?
                    .strip_prefix("bytes ")?
                    .split_once('/')?;
                let (start, end) = range.split_once('-')?;
                let start: i64 = start.parse().ok()?;
                let end: i64 = end.parse().ok()?;
                let length: i64 = length.parse().ok()?;
                if start != position
                    || size == 0
                    || end >= length
                    || start.checked_add(size - 1)? != end
                {
                    return None;
                }
                (start, length)
            }
            _ => return None,
        };
        Some(Self {
            start,
            length,
            data,
        })
    }

    fn remaining(&self, position: i64) -> Option<&[u8]> {
        let offset = usize::try_from(position - self.start).ok()?;
        (offset < self.data.len()).then(|| &self.data[offset..])
    }
}

struct Stream {
    path: String,
    manifest: bool,
    position: i64,
    chunk: Option<Chunk>,
    transport: Option<Arc<ReadState>>,
}

type InterruptFn = Option<unsafe extern "C" fn(*mut c_void) -> c_int>;

#[derive(Clone, Copy)]
struct Interrupt {
    callback: InterruptFn,
    context: *mut c_void,
}

impl Interrupt {
    fn cancelled(self) -> bool {
        // The context belongs to the FFmpeg callback and is only used on its calling thread.
        self.callback
            .is_some_and(|callback| unsafe { callback(self.context) != 0 })
    }
}

impl Stream {
    fn from_url(raw: &str) -> Option<Self> {
        let path = raw.strip_prefix(MEDIA_ROOT)?;
        let (path, transport) = if let Some(scoped) = path.strip_prefix('.') {
            let (key, _) = scoped.split_once('/')?;
            let path = &scoped[key.len()..];
            let state = PLAYBACK.lock().unwrap().get(key)?.upgrade()?;
            if path.rsplit_once('/')?.0 != state.root {
                return None;
            }
            (path, Some(state))
        } else {
            (path, None)
        };
        if let Some((_, name)) = crate::downloads::route(path) {
            return Some(Self {
                path: path.into(),
                manifest: name.ends_with(".m3u8") || name.ends_with(".mpd"),
                position: 0,
                chunk: None,
                transport,
            });
        }
        let (path, extension) = match path.split_once('.') {
            Some((path, extension @ ("m3u8" | "mp4" | "mpd" | "vtt"))) => (path, extension),
            None => (path, ""),
            _ => return None,
        };
        resource_path(path).then(|| Self {
            path: path.into(),
            manifest: matches!(extension, "m3u8" | "mpd"),
            position: 0,
            chunk: None,
            transport,
        })
    }

    fn stopped(&self, interrupt: Interrupt) -> bool {
        interrupt.cancelled()
            || self
                .transport
                .as_ref()
                .is_some_and(|state| state.failed.load(Ordering::Acquire))
    }

    fn fetch_request(
        &self,
        position: i64,
        interrupt: Interrupt,
        revalidate: bool,
    ) -> Option<Chunk> {
        if self.stopped(interrupt) {
            return None;
        }
        let mut request = Request::get(self.path.as_str());
        if !self.manifest {
            let end = position.saturating_add(CHUNK_SIZE - 1);
            request = request.header(header::RANGE, format!("bytes={position}-{end}"));
        }
        if revalidate {
            request = request.header(header::CACHE_CONTROL, "no-cache");
        }
        let request = request.body(Vec::new()).ok()?;
        let backend = BACKEND.get()?;
        let (sender, receiver) = mpsc::sync_channel(1);
        let transfer = tauri::async_runtime::spawn(async move {
            let _ = sender.send(backend.media(request).await);
        });
        // Waiting here blocks the decoder, while the existing async Rust backend handles I/O.
        let response = loop {
            match receiver.recv_timeout(Duration::from_millis(50)) {
                Ok(response) => break response,
                Err(mpsc::RecvTimeoutError::Timeout) if !self.stopped(interrupt) => continue,
                Err(_) => {
                    transfer.abort();
                    return None;
                }
            }
        };
        Chunk::from_response(position, response)
    }

    fn recover_chunk(
        &self,
        interrupt: Interrupt,
        mut request: impl FnMut(bool) -> Option<Chunk>,
    ) -> Option<Chunk> {
        let valid = |chunk: &Chunk| {
            self.chunk
                .as_ref()
                .is_none_or(|prev| prev.length == chunk.length)
        };
        if self.stopped(interrupt) {
            return None;
        }
        let initial = request(false).filter(valid);
        if self.stopped(interrupt) {
            return None;
        }
        if initial.is_some() {
            return initial;
        }
        let state = self.transport.as_ref()?;
        // FFmpeg advances to the next HLS segment when a read returns an error.
        // Retry here before any bytes or errors from this request reach the demuxer.
        let retry = request(true).filter(valid);
        if retry.is_none() && !interrupt.cancelled() {
            state.failed.store(true, Ordering::Release);
        }
        if self.stopped(interrupt) {
            None
        } else {
            retry
        }
    }

    fn fetch(&mut self, position: i64, interrupt: Interrupt) -> Option<()> {
        self.chunk = Some(self.recover_chunk(interrupt, |revalidate| {
            self.fetch_request(position, interrupt, revalidate)
        })?);
        Some(())
    }

    fn read(&mut self, buffer: &mut [u8], interrupt: Interrupt) -> Option<c_int> {
        if self.stopped(interrupt) {
            return None;
        }
        if self.chunk.as_ref().is_none_or(|chunk| {
            self.position < chunk.length && chunk.remaining(self.position).is_none()
        }) {
            self.fetch(self.position, interrupt)?;
        }
        let chunk = self.chunk.as_ref()?;
        if self.position >= chunk.length {
            return Some(0);
        }
        let data = chunk.remaining(self.position)?;
        let count = data.len().min(buffer.len());
        buffer[..count].copy_from_slice(&data[..count]);
        self.position += count as i64;
        Some(count as c_int)
    }

    fn seek(&mut self, offset: i64, whence: c_int, interrupt: Interrupt) -> Option<i64> {
        if self.stopped(interrupt) {
            return None;
        }
        const AVSEEK_SIZE: c_int = 0x10000;
        let base = match whence {
            0 => 0,             // SEEK_SET
            1 => self.position, // SEEK_CUR
            2 | AVSEEK_SIZE => {
                if self.chunk.is_none() {
                    self.fetch(0, interrupt)?;
                }
                let length = self.chunk.as_ref()?.length;
                if whence == AVSEEK_SIZE {
                    return Some(length);
                }
                length
            }
            _ => return None,
        };
        let next = base.checked_add(offset)?;
        if next < 0 {
            return None;
        }
        self.position = next;
        Some(next)
    }
}

#[repr(C)]
pub(super) struct MediaIO {
    open: unsafe extern "C" fn(*const c_char) -> *mut c_void,
    read: unsafe extern "C" fn(*mut c_void, *mut u8, c_int, InterruptFn, *mut c_void) -> c_int,
    seek: unsafe extern "C" fn(*mut c_void, i64, c_int, InterruptFn, *mut c_void) -> i64,
    close: unsafe extern "C" fn(*mut c_void),
}

pub(super) static MEDIA_IO: MediaIO = MediaIO {
    open,
    read,
    seek,
    close,
};

// FFmpeg owns each handle from open to close and serializes its read and seek calls.
unsafe extern "C" fn open(url: *const c_char) -> *mut c_void {
    CStr::from_ptr(url)
        .to_str()
        .ok()
        .and_then(Stream::from_url)
        .map_or(ptr::null_mut(), |stream| {
            Box::into_raw(Box::new(stream)).cast()
        })
}

unsafe extern "C" fn read(
    stream: *mut c_void,
    buffer: *mut u8,
    size: c_int,
    callback: InterruptFn,
    context: *mut c_void,
) -> c_int {
    if size <= 0 {
        return 0;
    }
    let stream = &mut *stream.cast::<Stream>();
    let buffer = slice::from_raw_parts_mut(buffer, size as usize);
    stream
        .read(buffer, Interrupt { callback, context })
        .unwrap_or(-1)
}

unsafe extern "C" fn seek(
    stream: *mut c_void,
    offset: i64,
    whence: c_int,
    callback: InterruptFn,
    context: *mut c_void,
) -> i64 {
    (&mut *stream.cast::<Stream>())
        .seek(offset, whence, Interrupt { callback, context })
        .unwrap_or(-1)
}

unsafe extern "C" fn close(stream: *mut c_void) {
    drop(Box::from_raw(stream.cast::<Stream>()));
}

#[cfg(test)]
mod tests {
    use super::*;

    const RESOURCE: &str =
        "/media/0123456789abcdef0123456789abcdef/abcdef0123456789abcdef0123456789";
    const NO_INTERRUPT: Interrupt = Interrupt {
        callback: None,
        context: ptr::null_mut(),
    };

    #[test]
    fn accepts_only_registered_resource_paths_in_the_internal_protocol() {
        for origin in [
            "yumiwatch-media://localhost",
            "https://yumiwatch-media.localhost",
        ] {
            let native_url = url(&format!("{origin}{RESOURCE}"), "m3u8").unwrap();
            let stream = Stream::from_url(native_url.to_str().unwrap()).unwrap();
            assert_eq!(stream.path, RESOURCE);
            assert!(stream.manifest);
        }
        for suffix in ["?query", ".ts", "/extra"] {
            assert!(Stream::from_url(&format!("{MEDIA_ROOT}{RESOURCE}{suffix}")).is_none());
        }
        assert!(
            !Stream::from_url(&format!("{MEDIA_ROOT}{RESOURCE}"))
                .unwrap()
                .manifest
        );
        assert!(Stream::from_url("yumiwatch://media/https://example.com/stream").is_none());
        let direct = "https://example.com/video.m3u8?quality=720";
        assert_eq!(url(direct, "m3u8").unwrap().to_str().unwrap(), direct);
    }

    #[test]
    fn reads_and_seeks_in_a_partial_response_using_absolute_offsets() {
        let response = |range| {
            Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, range)
                .body(vec![11, 22, 33])
                .unwrap()
        };
        for invalid in ["bytes 4-6/8", "bytes 5-9/10", "bytes 5-7/7", "bytes 5-7/*"] {
            assert!(Chunk::from_response(5, response(invalid)).is_none());
        }
        let mut stream = Stream::from_url(&format!("{MEDIA_ROOT}{RESOURCE}.mp4")).unwrap();
        stream.chunk = Chunk::from_response(5, response("bytes 5-7/8"));
        assert_eq!(stream.seek(0, 0x10000, NO_INTERRUPT), Some(8));
        assert_eq!(stream.seek(6, 0, NO_INTERRUPT), Some(6));
        let mut buffer = [0; 3];
        assert_eq!(stream.read(&mut buffer, NO_INTERRUPT), Some(2));
        assert_eq!(buffer, [22, 33, 0]);
        assert_eq!(stream.read(&mut buffer, NO_INTERRUPT), Some(0));
        assert_eq!(stream.seek(-3, 2, NO_INTERRUPT), Some(5));
        assert_eq!(stream.read(&mut buffer, NO_INTERRUPT), Some(3));
        assert_eq!(buffer, [11, 22, 33]);
    }

    #[test]
    fn retries_the_same_chunk_before_ffmpeg_can_advance() {
        let url = url(
            &format!("https://yumiwatch-media.localhost{RESOURCE}"),
            "m3u8",
        )
        .unwrap();
        let (scoped, transport) = PlaybackTransport::track(&url).unwrap();
        let stream = Stream::from_url(scoped.to_str().unwrap()).unwrap();
        let mut requests = Vec::new();
        let chunk = stream
            .recover_chunk(NO_INTERRUPT, |revalidate| {
                requests.push(revalidate);
                if revalidate {
                    Chunk::from_response(0, Response::new(vec![1, 2, 3]))
                } else {
                    None
                }
            })
            .unwrap();
        assert_eq!(requests, [false, true]);
        assert_eq!(chunk.data, [1, 2, 3]);
        assert!(!transport.failed());
    }

    #[test]
    fn exhausted_segment_stops_only_its_own_player() {
        let url = url(
            &format!("https://yumiwatch-media.localhost{RESOURCE}"),
            "m3u8",
        )
        .unwrap();
        let (scoped, transport) = PlaybackTransport::track(&url).unwrap();
        let (other, other_transport) = PlaybackTransport::track(&url).unwrap();
        let scoped = scoped.to_str().unwrap();
        let original = Stream::from_url(scoped).unwrap();
        let prefix = scoped.rsplit_once('/').unwrap().0;
        let mut next = Stream::from_url(&format!("{prefix}/{}", "b".repeat(32))).unwrap();
        next.chunk = Chunk::from_response(0, Response::new(vec![4, 5, 6]));
        let mut requests = Vec::new();
        assert!(original
            .recover_chunk(NO_INTERRUPT, |retry| {
                requests.push(retry);
                None
            })
            .is_none());
        assert_eq!(requests, [false, true]);
        assert!(transport.failed());
        assert!(!other_transport.failed());
        assert_eq!(next.read(&mut [0; 3], NO_INTERRUPT), None);
        assert!(!Stream::from_url(other.to_str().unwrap())
            .unwrap()
            .stopped(NO_INTERRUPT));
        assert!(!Stream::from_url(url.to_str().unwrap())
            .unwrap()
            .stopped(NO_INTERRUPT));
        let host = scoped
            .strip_suffix(".m3u8")
            .unwrap()
            .strip_suffix(RESOURCE)
            .unwrap();
        assert!(Stream::from_url(&format!(
            "{host}/media/{}/{}",
            "c".repeat(32),
            "b".repeat(32)
        ))
        .is_none());
        drop(transport);
        assert!(Stream::from_url(scoped).is_none());
    }
}
