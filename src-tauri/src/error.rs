//! Ошибки ядра. Окно получает код и само подбирает к нему текст на нужном языке.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AppError {
    pub code: &'static str,
    pub detail: String,
}

pub type Result<T> = std::result::Result<T, AppError>;

impl AppError {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self { code, detail: detail.into() }
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.detail)
    }
}

impl std::error::Error for AppError {}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        use std::io::ErrorKind::*;
        // 32 и 33 в Windows: файл занят другой программой. 112 и 39: диск заполнен.
        let code = match (e.kind(), e.raw_os_error()) {
            (_, Some(32 | 33)) if cfg!(windows) => "busy",
            (_, Some(112 | 39)) if cfg!(windows) => "full",
            (NotFound, _) => "missing",
            (PermissionDenied, _) => "denied",
            (AlreadyExists, _) => "exists",
            _ => "io",
        };
        Self::new(code, e.to_string())
    }
}

impl From<zip::result::ZipError> for AppError {
    fn from(e: zip::result::ZipError) -> Self {
        Self::new("badcopy", e.to_string())
    }
}
