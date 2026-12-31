//! Titik masuk Vercel: satu fungsi melayani semua /api/*.
use tower::ServiceBuilder;
use vercel_runtime::{Error, axum::VercelLayer};

#[tokio::main]
async fn main() -> Result<(), Error> {
    let app = ServiceBuilder::new()
        .layer(VercelLayer::new())
        .service(ruang_temu::router(true));
    vercel_runtime::run(app).await
}
