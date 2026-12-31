use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

pub struct ApiError(pub StatusCode, pub String);
pub type Res<T> = Result<T, ApiError>;

pub fn fail<T>(status: StatusCode, msg: &str) -> Res<T> {
    Err(ApiError(status, msg.into()))
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        eprintln!("database error: {e}");
        ApiError(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Database sedang bermasalah. Coba lagi sebentar.".into(),
        )
    }
}

fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("sumber acak OS tidak tersedia");
    b
}

/// Token rahasia 256-bit.
pub fn secret() -> String {
    URL_SAFE_NO_PAD.encode(random::<32>())
}

/// ID 128-bit dalam hex, aman dipakai di URL.
pub fn new_id() -> String {
    hex(&random::<16>())
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn sha256(s: &str) -> String {
    hex(&Sha256::digest(s.as_bytes()))
}

/// Kode meeting berbentuk abc-defg-hij.
pub fn meeting_code() -> String {
    let mut letters = String::new();
    while letters.len() < 10 {
        let [b] = random::<1>();
        // 234 = 26 * 9; sisanya dibuang supaya sebaran huruf merata
        if b < 234 {
            letters.push((b'a' + b % 26) as char);
        }
    }
    format!("{}-{}-{}", &letters[..3], &letters[3..7], &letters[7..])
}

pub fn jwt(claims: &Value, key: &str) -> String {
    let head = URL_SAFE_NO_PAD.encode(br#"{"alg":"HS256","typ":"JWT"}"#);
    let body = URL_SAFE_NO_PAD.encode(claims.to_string());
    let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).expect("HMAC menerima semua panjang");
    mac.update(format!("{head}.{body}").as_bytes());
    let sig = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    format!("{head}.{body}.{sig}")
}

/// Rapikan teks isian pengguna; None kalau kosong atau terlalu panjang.
pub fn clean(s: &str, max: usize) -> Option<String> {
    let s: String = s.chars().filter(|c| !c.is_control()).collect();
    let s = s.trim();
    (!s.is_empty() && s.chars().count() <= max).then(|| s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jwt_matches_known_vector() {
        // Dihitung terpisah dengan node:crypto
        assert_eq!(
            jwt(&json!({"a": 1}), "secret"),
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJhIjoxfQ.57TF7smP9XDhIexBqPC-F1toZReYZLWb_YRU5tv0sxM"
        );
    }

    #[test]
    fn codes_have_expected_shape() {
        for _ in 0..200 {
            let c = meeting_code();
            let parts: Vec<_> = c.split('-').map(str::len).collect();
            assert_eq!(parts, [3, 4, 3]);
            assert!(c.chars().all(|c| c == '-' || c.is_ascii_lowercase()));
        }
    }

    #[test]
    fn clean_trims_and_limits() {
        assert_eq!(clean("  Budi\n ", 10).as_deref(), Some("Budi"));
        assert_eq!(clean("   ", 10), None);
        assert_eq!(clean("abcdef", 5), None);
    }
}
