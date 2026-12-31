use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{AppendHeaders, IntoResponse},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{App, client_ip, host, rate_limit, util::*};

const MAX_PARTICIPANTS: u32 = 30;

#[derive(Serialize, sqlx::FromRow)]
pub struct Meeting {
    code: String,
    #[serde(skip)]
    host_hash: String,
    title: String,
    waiting_room: bool,
    locked: bool,
    ended: bool,
    created_at: i64,
}

impl Meeting {
    fn is_host(&self, h: &HeaderMap) -> bool {
        host::hash(h).is_some_and(|k| k == self.host_hash)
    }
}

const SELECT: &str = "select code, host_hash, title, waiting_room, locked,
    ended_at is not null as ended, extract(epoch from created_at)::bigint as created_at
    from meetings";

async fn find(app: &App, code: &str) -> Res<Meeting> {
    sqlx::query_as(&format!("{SELECT} where code = $1"))
        .bind(code)
        .fetch_optional(&app.db)
        .await?
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "Meeting tidak ditemukan. Periksa lagi kodenya.".into()))
}

async fn find_open(app: &App, code: &str) -> Res<Meeting> {
    let m = find(app, code).await?;
    if m.ended {
        return fail(StatusCode::GONE, "Meeting ini sudah berakhir.");
    }
    Ok(m)
}

/// Semua aksi host lewat sini. Peserta tidak pernah memegang izin admin LiveKit.
async fn find_as_host(app: &App, h: &HeaderMap, code: &str) -> Res<Meeting> {
    let m = find(app, code).await?;
    if !m.is_host(h) {
        return fail(StatusCode::FORBIDDEN, "Hanya host yang bisa melakukan ini.");
    }
    Ok(m)
}

pub async fn list(State(app): State<App>, h: HeaderMap) -> Res<Json<Vec<Meeting>>> {
    let Some(me) = host::hash(&h) else { return Ok(Json(vec![])) };
    let rows = sqlx::query_as(&format!(
        "{SELECT} where host_hash = $1 and ended_at is null order by meetings.created_at desc limit 20"
    ))
    .bind(me)
    .fetch_all(&app.db)
    .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct Create {
    title: String,
    waiting_room: bool,
    access_code: Option<String>,
}

pub async fn create(State(app): State<App>, h: HeaderMap, Json(b): Json<Create>) -> Res<impl IntoResponse> {
    rate_limit(&app.db, format!("create:{}", client_ip(&h)), 20, 3600.0).await?;
    // Batas di atas dihitung sebelum pengecekan ini, jadi kode tidak bisa ditebak berulang-ulang
    if let Some(code) = &app.create_code {
        let given = b.access_code.as_deref().unwrap_or_default().trim();
        if sha256(given) != sha256(code) {
            return fail(StatusCode::FORBIDDEN, "Kode akses salah. Minta kodenya ke pengelola situs.");
        }
    }
    sqlx::query("delete from rate_limits where reset_at < now()").execute(&app.db).await?;
    // Nama tamu tidak disimpan lebih dari seminggu
    sqlx::query("delete from join_requests where created_at < now() - interval '7 days'")
        .execute(&app.db)
        .await?;
    let title = if b.title.trim().is_empty() {
        "Meeting".into()
    } else {
        match clean(&b.title, 100) {
            Some(t) => t,
            None => return fail(StatusCode::BAD_REQUEST, "Judul maksimal 100 karakter."),
        }
    };
    let key = host::key(&h).map_or_else(secret, str::to_string);
    let code = meeting_code();
    sqlx::query("insert into meetings (code, host_hash, title, waiting_room) values ($1, $2, $3, $4)")
        .bind(&code)
        .bind(sha256(&key))
        .bind(title)
        .bind(b.waiting_room)
        .execute(&app.db)
        .await?;
    Ok((AppendHeaders([(header::SET_COOKIE, host::cookie(&app, &key))]), Json(json!({ "code": code }))))
}

pub async fn info(State(app): State<App>, h: HeaderMap, Path(code): Path<String>) -> Res<Json<Value>> {
    let m = find_open(&app, &code).await?;
    let is_host = m.is_host(&h);
    Ok(Json(json!({ "meeting": m, "is_host": is_host })))
}

#[derive(Deserialize)]
pub struct Update {
    locked: Option<bool>,
    waiting_room: Option<bool>,
}

pub async fn update(
    State(app): State<App>,
    h: HeaderMap,
    Path(code): Path<String>,
    Json(b): Json<Update>,
) -> Res<Json<Meeting>> {
    find_as_host(&app, &h, &code).await?;
    sqlx::query(
        "update meetings set locked = coalesce($2, locked), waiting_room = coalesce($3, waiting_room)
         where code = $1",
    )
    .bind(&code)
    .bind(b.locked)
    .bind(b.waiting_room)
    .execute(&app.db)
    .await?;
    Ok(Json(find(&app, &code).await?))
}

async fn admit(app: &App, code: &str, identity: &str, name: &str, role: &str) -> Res<Json<Value>> {
    // Aman dipanggil berulang; memastikan batas jumlah peserta terpasang
    app.lk
        .call(
            "CreateRoom",
            code,
            json!({ "name": code, "max_participants": MAX_PARTICIPANTS, "empty_timeout": 300 }),
        )
        .await?;
    Ok(Json(json!({
        "status": "admitted",
        "url": app.lk.url,
        "token": app.lk.join_token(code, identity, name, role),
    })))
}

#[derive(Deserialize)]
pub struct Join {
    name: String,
}

pub async fn join(
    State(app): State<App>,
    h: HeaderMap,
    Path(code): Path<String>,
    Json(b): Json<Join>,
) -> Res<Json<Value>> {
    // Batasnya longgar karena satu kantor atau sekolah bisa berbagi satu IP
    rate_limit(&app.db, format!("join:{}", client_ip(&h)), 200, 600.0).await?;
    let m = find_open(&app, &code).await?;
    let Some(name) = clean(&b.name, 60) else {
        return fail(StatusCode::BAD_REQUEST, "Nama wajib diisi, maksimal 60 karakter.");
    };
    if m.is_host(&h) {
        return admit(&app, &code, &format!("h-{}", new_id()), &name, "host").await;
    }
    if m.locked {
        return fail(StatusCode::LOCKED, "Meeting ini dikunci oleh host.");
    }
    let (id, key) = (new_id(), secret());
    let status = if m.waiting_room { "waiting" } else { "admitted" };
    sqlx::query(
        "insert into join_requests (id, meeting_code, name, secret_hash, status) values ($1, $2, $3, $4, $5)",
    )
    .bind(&id)
    .bind(&code)
    .bind(&name)
    .bind(sha256(&key))
    .bind(status)
    .execute(&app.db)
    .await?;
    let mut out = if m.waiting_room {
        Json(json!({ "status": "waiting" }))
    } else {
        admit(&app, &code, &format!("g-{id}"), &name, "guest").await?
    };
    out["request_id"] = json!(id);
    out["secret"] = json!(key);
    Ok(out)
}

#[derive(Deserialize)]
pub struct Ticket {
    request_id: String,
    secret: String,
}

pub async fn join_status(
    State(app): State<App>,
    Path(code): Path<String>,
    Json(b): Json<Ticket>,
) -> Res<Json<Value>> {
    find_open(&app, &code).await?;
    let row: Option<(String, String)> = sqlx::query_as(
        "update join_requests set last_seen = now()
         where id = $1 and meeting_code = $2 and secret_hash = $3 returning name, status",
    )
    .bind(&b.request_id)
    .bind(&code)
    .bind(sha256(&b.secret))
    .fetch_optional(&app.db)
    .await?;
    match row {
        None => fail(StatusCode::NOT_FOUND, "Permintaan masuk tidak ditemukan. Silakan gabung ulang."),
        Some((name, s)) if s == "admitted" => {
            admit(&app, &code, &format!("g-{}", b.request_id), &name, "guest").await
        }
        Some((_, s)) => Ok(Json(json!({ "status": s }))),
    }
}

pub async fn waiting(State(app): State<App>, h: HeaderMap, Path(code): Path<String>) -> Res<Json<Value>> {
    find_as_host(&app, &h, &code).await?;
    // Tab di latar belakang hanya boleh menyapa server sekitar semenit sekali
    let rows: Vec<(String, String)> = sqlx::query_as(
        "select id, name from join_requests
         where meeting_code = $1 and status = 'waiting' and last_seen > now() - interval '75 seconds'
         order by created_at",
    )
    .bind(&code)
    .fetch_all(&app.db)
    .await?;
    let list: Vec<_> = rows.into_iter().map(|(id, name)| json!({ "id": id, "name": name })).collect();
    Ok(Json(json!(list)))
}

#[derive(Deserialize)]
pub struct Decision {
    admit: bool,
}

pub async fn decide(
    State(app): State<App>,
    h: HeaderMap,
    Path((code, id)): Path<(String, String)>,
    Json(b): Json<Decision>,
) -> Res<Json<Value>> {
    find_as_host(&app, &h, &code).await?;
    sqlx::query(
        "update join_requests set status = $3 where id = $1 and meeting_code = $2 and status = 'waiting'",
    )
    .bind(id)
    .bind(code)
    .bind(if b.admit { "admitted" } else { "denied" })
    .execute(&app.db)
    .await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct Mute {
    /// Kosong berarti semua peserta selain host
    identity: Option<String>,
}

pub async fn mute(
    State(app): State<App>,
    h: HeaderMap,
    Path(code): Path<String>,
    Json(b): Json<Mute>,
) -> Res<Json<Value>> {
    find_as_host(&app, &h, &code).await?;
    let list = app.lk.call("ListParticipants", &code, json!({ "room": code })).await?;
    let people = list.as_ref().and_then(|v| v["participants"].as_array()).cloned().unwrap_or_default();
    let mut muted = 0;
    for p in &people {
        let who = p["identity"].as_str().unwrap_or_default();
        let wanted = match &b.identity {
            Some(id) => id == who,
            None => !who.starts_with("h-"),
        };
        if !wanted {
            continue;
        }
        for t in p["tracks"].as_array().into_iter().flatten() {
            if t["source"] == "MICROPHONE" && t["muted"] != true {
                let body = json!({ "room": code, "identity": who, "track_sid": t["sid"], "muted": true });
                app.lk.call("MutePublishedTrack", &code, body).await?;
                muted += 1;
            }
        }
    }
    Ok(Json(json!({ "muted": muted })))
}

#[derive(Deserialize)]
pub struct Remove {
    identity: String,
}

pub async fn remove(
    State(app): State<App>,
    h: HeaderMap,
    Path(code): Path<String>,
    Json(b): Json<Remove>,
) -> Res<Json<Value>> {
    find_as_host(&app, &h, &code).await?;
    if let Some(id) = b.identity.strip_prefix("g-") {
        sqlx::query("update join_requests set status = 'removed' where id = $1 and meeting_code = $2")
            .bind(id)
            .bind(&code)
            .execute(&app.db)
            .await?;
    }
    app.lk
        .call("RemoveParticipant", &code, json!({ "room": code, "identity": b.identity }))
        .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn end(State(app): State<App>, h: HeaderMap, Path(code): Path<String>) -> Res<Json<Value>> {
    find_as_host(&app, &h, &code).await?;
    sqlx::query("update meetings set ended_at = coalesce(ended_at, now()) where code = $1")
        .bind(&code)
        .execute(&app.db)
        .await?;
    app.lk.call("DeleteRoom", &code, json!({ "room": code })).await?;
    Ok(Json(json!({ "ok": true })))
}
