//! Server lokal untuk pengembangan. Dijalankan oleh `npm run dev`.
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let addr = "127.0.0.1:3001";
    let listener = tokio::net::TcpListener::bind(addr).await?;
    println!("API siap di http://{addr}");
    axum::serve(listener, ruang_temu::router(false)).await?;
    Ok(())
}
