use serde::Deserialize;
use std::{
    ffi::{CStr, CString},
    path::Path,
};

#[cfg(target_os = "android")]
const DEFAULT_SCALE: &CStr = c"bilinear";
#[cfg(not(target_os = "android"))]
const DEFAULT_SCALE: &CStr = c"lanczos";

#[derive(Default, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum UpscaleMode {
    #[default]
    Default,
    EwaLanczos,
    Fsr,
    Anime4k,
    Fsrcnnx,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum SharpenLevel {
    Off,
    Moderate,
    Strong,
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum SharpenSetting {
    Level(SharpenLevel),
    Legacy(bool),
}

pub(crate) struct UpscaleOptions {
    pub(crate) scale: &'static CStr,
    pub(crate) shader: Option<CString>,
    pub(crate) sharpen: Option<CString>,
}

impl UpscaleMode {
    pub(crate) fn options(
        self,
        directory: Option<&Path>,
        sharpen: Option<SharpenSetting>,
    ) -> UpscaleOptions {
        let level = match sharpen {
            Some(SharpenSetting::Level(level)) => level,
            Some(SharpenSetting::Legacy(true)) => SharpenLevel::Moderate,
            _ => SharpenLevel::Off,
        };
        let shader_path = |name| {
            let path = directory?.join(name);
            CString::new(path.as_os_str().as_encoded_bytes()).ok()
        };
        let shader = match self {
            Self::Default | Self::EwaLanczos => None,
            Self::Fsr => Some("FSR.glsl"),
            Self::Anime4k => Some("Anime4K_Upscale_CNN_x2_S.glsl"),
            Self::Fsrcnnx => Some("FSRCNNX_x2_8-0-4-1.glsl"),
        }
        .and_then(shader_path);
        UpscaleOptions {
            scale: if matches!(self, Self::Default) {
                DEFAULT_SCALE
            } else {
                c"ewa_lanczos"
            },
            shader,
            sharpen: match level {
                SharpenLevel::Off => None,
                SharpenLevel::Moderate => shader_path("UpscaleSharpen.glsl"),
                SharpenLevel::Strong => shader_path("UpscaleSharpenStrong.glsl"),
            },
        }
    }
}

#[cfg(desktop)]
pub(crate) fn resource_directory(window: &tauri::WebviewWindow) -> Option<std::path::PathBuf> {
    use tauri::Manager;

    let bundled = window
        .path()
        .resource_dir()
        .ok()
        .map(|dir| dir.join("upscaling"));
    if bundled.as_ref().is_some_and(|dir| dir.is_dir()) {
        return bundled;
    }
    cfg!(debug_assertions)
        .then(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("src/native_video/shaders"))
}
