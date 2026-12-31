use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{AppendHeaders, IntoResponse},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{App, client_ip, rate_limit, util::*};

const COOKIE: &str = "rt_session";
const SESSION_DAYS: i32 = 30;

#[derive(Serialize, sqlx::FromRow)]
pub struct User {
    #[serde(skip)]
    pub id: String,
    pub name: String,
    pub email: String,
}

#[derive(Deserialize)]
pub struct Signup {
    name: String,
    email: String,
    password: String,
}

#[derive(Deserialize)]
pub struct Login {
    email: String,
    password: String,
}

fn session_token(h: &HeaderMap) -> Option<&str> {
    h.get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|p| p.trim().strip_prefix(COOKIE)?.strip_prefix('='))
}

fn cookie(app: &App, value: &str, max_age: i64) -> AppendHeaders<[(header::HeaderName, String); 1]> {
    let secure = if app.secure_cookie { "; Secure" } else { "" };
    AppendHeaders([(
        header::SET_COOKIE,
        format!("{COOKIE}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"),
    )])
}

pub async fn current(app: &App, h: &HeaderMap) -> Res<Option<User>> {
    let Some(token) = session_token(h) else { return Ok(None) };
    Ok(sqlx::query_as(
        "select u.id, u.name, u.email from sessions s join users u on u.id = s.user_id
         where s.token_hash = $1 and s.expires_at > now()",
    )
    .bind(sha256(token))
    .fetch_optional(&app.db)
    .await?)
}

pub async fn require(app: &App, h: &HeaderMap) -> Res<User> {
    current(app, h)
        .await?
        .ok_or_else(|| ApiError(StatusCode::UNAUTHORIZED, "Silakan masuk dulu.".into()))
}

async fn start_session(app: &App, user: User) -> Res<impl IntoResponse + use<>> {
    let token = secret();
    sqlx::query(
        "insert into sessions (token_hash, user_id, expires_at)
         values ($1, $2, now() + $3 * interval '1 day')",
    )
    .bind(sha256(&token))
    .bind(&user.id)
    .bind(f64::from(SESSION_DAYS))
    .execute(&app.db)
    .await?;
    sqlx::query("delete from sessions where expires_at < now()").execute(&app.db).await?;
    sqlx::query("delete from rate_limits where reset_at < now()").execute(&app.db).await?;
    Ok((cookie(app, &token, i64::from(SESSION_DAYS) * 86400), Json(user)))
}

pub async fn signup(State(app): State<App>, h: HeaderMap, Json(b): Json<Signup>) -> Res<impl IntoResponse> {
    if !app.allow_signup {
        return fail(StatusCode::FORBIDDEN, "Pendaftaran akun baru sedang ditutup.");
    }
    rate_limit(&app.db, format!("signup:{}", client_ip(&h)), 10, 3600.0).await?;
    let Some(name) = clean(&b.name, 60) else {
        return fail(StatusCode::BAD_REQUEST, "Nama wajib diisi, maksimal 60 karakter.");
    };
    let email = b.email.trim().to_lowercase();
    let valid = email.len() <= 200
        && !email.contains(char::is_whitespace)
        && email.split_once('@').is_some_and(|(a, d)| !a.is_empty() && d.contains('.'));
    if !valid {
        return fail(StatusCode::BAD_REQUEST, "Format email tidak valid.");
    }
    if b.password.chars().count() < 8 || b.password.len() > 200 {
        return fail(StatusCode::BAD_REQUEST, "Password harus 8 sampai 200 karakter.");
    }
    let hash = hash_password(b.password).await?;
    let user = User { id: new_id(), name, email };
    let added = sqlx::query(
        "insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)
         on conflict (email) do nothing",
    )
    .bind(&user.id)
    .bind(&user.email)
    .bind(&user.name)
    .bind(hash)
    .execute(&app.db)
    .await?;
    if added.rows_affected() == 0 {
        return fail(StatusCode::CONFLICT, "Email ini sudah terdaftar. Silakan masuk.");
    }
    start_session(&app, user).await
}

pub async fn login(State(app): State<App>, h: HeaderMap, Json(b): Json<Login>) -> Res<impl IntoResponse> {
    let email = b.email.trim().to_lowercase();
    let ip = client_ip(&h);
    rate_limit(&app.db, format!("login:{ip}"), 50, 900.0).await?;
    rate_limit(&app.db, format!("login:{ip}:{}", sha256(&email)), 10, 900.0).await?;
    let row: Option<(String, String, String)> =
        sqlx::query_as("select id, name, password_hash from users where email = $1")
            .bind(&email)
            .fetch_optional(&app.db)
            .await?;
    let ok = verify_password(b.password, row.as_ref().map(|r| r.2.clone())).await;
    match row {
        Some((id, name, _)) if ok => start_session(&app, User { id, name, email }).await,
        _ => fail(StatusCode::UNAUTHORIZED, "Email atau password salah."),
    }
}

pub async fn logout(State(app): State<App>, h: HeaderMap) -> Res<impl IntoResponse> {
    if let Some(t) = session_token(&h) {
        sqlx::query("delete from sessions where token_hash = $1")
            .bind(sha256(t))
            .execute(&app.db)
            .await?;
    }
    Ok((cookie(&app, "", 0), Json(json!({ "ok": true }))))
}

pub async fn me(State(app): State<App>, h: HeaderMap) -> Res<Json<Value>> {
    Ok(Json(json!({ "user": current(&app, &h).await?, "allow_signup": app.allow_signup })))
}
