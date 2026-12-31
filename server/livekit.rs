//! Klien kecil untuk LiveKit: membuat token masuk dan memanggil RoomService.
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;
use serde_json::{Value, json};

use crate::util::{ApiError, Res, jwt};

pub struct LiveKit {
    /// Alamat wss:// yang dipakai browser
    pub url: String,
    key: String,
    secret: String,
    http: reqwest::Client,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

impl LiveKit {
    pub fn new(url: String, key: String, secret: String) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(8))
            .build()
            .expect("klien HTTP");
        Self { url: url.trim_end_matches('/').into(), key, secret, http }
    }

    /// Token masuk berlaku singkat. Peserta yang sudah tersambung mendapat
    /// perpanjangan otomatis dari LiveKit.
    pub fn join_token(&self, room: &str, identity: &str, name: &str, role: &str) -> String {
        let t = now();
        jwt(
            &json!({
                "iss": self.key, "sub": identity, "name": name,
                "nbf": t - 10, "exp": t + 600,
                "metadata": json!({ "role": role }).to_string(),
                "video": {
                    "room": room, "roomJoin": true,
                    "canPublish": true, "canPublishData": true, "canSubscribe": true,
                },
            }),
            &self.secret,
        )
    }

    /// Ok(None) berarti ruangan atau pesertanya memang tidak ada.
    pub async fn call(&self, method: &str, room: &str, body: Value) -> Res<Option<Value>> {
        let t = now();
        let token = jwt(
            &json!({
                "iss": self.key, "nbf": t - 10, "exp": t + 60,
                "video": { "room": room, "roomAdmin": true, "roomCreate": true },
            }),
            &self.secret,
        );
        let base = self.url.replacen("ws", "http", 1); // wss:// -> https://
        let err = |detail: String| {
            eprintln!("livekit {method}: {detail}");
            ApiError(StatusCode::BAD_GATEWAY, "Server video sedang bermasalah. Coba lagi.".into())
        };
        let res = self
            .http
            .post(format!("{base}/twirp/livekit.RoomService/{method}"))
            .bearer_auth(token)
            .json(&body)
            .send()
            .await
            .map_err(|e| err(e.to_string()))?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !res.status().is_success() {
            let status = res.status();
            return Err(err(format!("{status} {}", res.text().await.unwrap_or_default())));
        }
        res.json().await.map(Some).map_err(|e| err(e.to_string()))
    }
}
