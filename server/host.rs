//! Tanpa akun: browser yang membuat meeting memegang kunci acak di cookie,
//! dan kunci itulah yang membuatnya menjadi host.
use axum::http::{HeaderMap, header};

use crate::{App, util::sha256};

const COOKIE: &str = "rt_host";
const MAX_AGE: u32 = 365 * 86400;

pub fn key(h: &HeaderMap) -> Option<&str> {
    h.get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|p| p.trim().strip_prefix(COOKIE)?.strip_prefix('='))
        // Kunci buatan server selalu 43 karakter (256 bit)
        .filter(|k| k.len() == 43)
}

/// Yang disimpan di database hanya hash-nya.
pub fn hash(h: &HeaderMap) -> Option<String> {
    key(h).map(sha256)
}

pub fn cookie(app: &App, key: &str) -> String {
    let secure = if app.secure_cookie { "; Secure" } else { "" };
    format!("{COOKIE}={key}; Path=/; HttpOnly; SameSite=Lax; Max-Age={MAX_AGE}{secure}")
}
