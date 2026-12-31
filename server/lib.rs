//! API aplikasi rapat video: meeting, ruang tunggu, dan izin masuk LiveKit.
//! Video dan audio tidak pernah lewat sini; browser terhubung langsung ke LiveKit.
mod host;
mod livekit;
mod meetings;
mod util;

use std::{env, str::FromStr, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::json;
use sqlx::{
    Executor,
    postgres::{PgConnectOptions, PgPool, PgPoolOptions},
};
use tokio::sync::OnceCell;
use util::{ApiError, Res, fail};

#[derive(Clone)]
pub(crate) struct App {
    db: PgPool,
    lk: Arc<livekit::LiveKit>,
    secure_cookie: bool,
    /// Kalau diisi, hanya orang yang tahu kode ini yang bisa membuat meeting
    create_code: Option<String>,
    migrated: Arc<OnceCell<()>>,
}

fn var(name: &str) -> Result<String, String> {
    env::var(name)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .ok_or_else(|| format!("{name} belum diisi"))
}

fn build(secure_cookie: bool) -> Result<App, String> {
    let url = var("DATABASE_URL")?;
    let opts = PgConnectOptions::from_str(&url).map_err(|_| "DATABASE_URL tidak valid".to_string())?;
    let max = var("DB_MAX_CONNECTIONS").ok().and_then(|v| v.parse().ok()).unwrap_or(5);
    // PGlite (database lokal) memakai satu sesi untuk semua koneksi, sehingga nama
    // prepared statement dari koneksi lama harus dibersihkan dulu
    let shared_session = var("DB_SHARED_SESSION").is_ok();
    let db = PgPoolOptions::new()
        .after_connect(move |conn, _| {
            Box::pin(async move {
                if shared_session {
                    conn.execute("deallocate all").await?;
                }
                Ok(())
            })
        })
        .max_connections(max)
        .acquire_timeout(Duration::from_secs(10))
        .idle_timeout(Duration::from_secs(30))
        .connect_lazy_with(opts);
    Ok(App {
        db,
        lk: Arc::new(livekit::LiveKit::new(
            var("LIVEKIT_URL")?,
            var("LIVEKIT_API_KEY")?,
            var("LIVEKIT_API_SECRET")?,
        )),
        secure_cookie,
        create_code: var("CREATE_CODE").ok(),
        migrated: Arc::default(),
    })
}

pub fn router(secure_cookie: bool) -> Router {
    let app = match build(secure_cookie) {
        Ok(app) => app,
        Err(e) => {
            eprintln!("konfigurasi: {e}");
            return Router::new().fallback(move || {
                let msg = format!("Server belum dikonfigurasi: {e}.");
                async move { ApiError(StatusCode::SERVICE_UNAVAILABLE, msg) }
            });
        }
    };
    let needs_code = app.create_code.is_some();
    let api = Router::new()
        .route("/meetings", get(meetings::list).post(meetings::create))
        .route("/meetings/{code}", get(meetings::info).patch(meetings::update))
        .route("/meetings/{code}/join", post(meetings::join))
        .route("/meetings/{code}/join/status", post(meetings::join_status))
        .route("/meetings/{code}/waiting", get(meetings::waiting))
        .route("/meetings/{code}/waiting/{id}", post(meetings::decide))
        .route("/meetings/{code}/mute", post(meetings::mute))
        .route("/meetings/{code}/remove", post(meetings::remove))
        .route("/meetings/{code}/end", post(meetings::end))
        .fallback(|| async { ApiError(StatusCode::NOT_FOUND, "Alamat API tidak ditemukan.".into()) })
        .layer(middleware::from_fn_with_state(app.clone(), prepare))
        // Setelah layer, supaya tetap menjawab walau database bermasalah
        .route("/health", get(|| async { Json(json!({ "ok": true })) }))
        .route("/config", get(move || async move { Json(json!({ "needs_code": needs_code })) }))
        .with_state(app);
    Router::new().nest("/api", api)
}

/// Siapkan tabel sekali per proses, dan cegah respons pribadi tersimpan di cache.
async fn prepare(State(app): State<App>, req: Request, next: Next) -> Response {
    if let Err(e) = app.migrated.get_or_try_init(|| migrate(&app.db)).await {
        return ApiError::from(e).into_response();
    }
    let mut res = next.run(req).await;
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

async fn migrate(db: &PgPool) -> Result<(), sqlx::Error> {
    let mut tx = db.begin().await?;
    // Kunci ini mencegah beberapa instance membuat tabel bersamaan
    tx.execute(sqlx::raw_sql("select pg_advisory_xact_lock(727001)")).await?;
    tx.execute(sqlx::raw_sql(include_str!("schema.sql"))).await?;
    tx.commit().await
}

/// IP klien. Vercel selalu menimpa header ini, jadi tidak bisa dipalsukan di sana.
pub(crate) fn client_ip(h: &HeaderMap) -> String {
    h.get("x-real-ip")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("local")
        .to_string()
}

pub(crate) async fn rate_limit(db: &PgPool, key: String, max: i32, window_secs: f64) -> Res<()> {
    let (count,): (i32,) = sqlx::query_as(
        "insert into rate_limits as r (key, count, reset_at)
         values ($1, 1, now() + $2 * interval '1 second')
         on conflict (key) do update set
           count = case when r.reset_at < now() then 1 else r.count + 1 end,
           reset_at = case when r.reset_at < now() then excluded.reset_at else r.reset_at end
         returning count",
    )
    .bind(key)
    .bind(window_secs)
    .fetch_one(db)
    .await?;
    if count > max {
        return fail(StatusCode::TOO_MANY_REQUESTS, "Terlalu banyak percobaan. Tunggu beberapa menit.");
    }
    Ok(())
}
