import { home } from "./home";

const app = document.getElementById("app")!;
let cleanup: (() => void) | void;

export function go(path: string) {
  history.pushState(null, "", path);
  void route();
}

async function route() {
  cleanup?.();
  cleanup = undefined;
  app.replaceChildren();
  const code = location.pathname.match(/^\/m\/([a-z-]+)\/?$/)?.[1];
  if (!code) return home(app);
  // Mesin video hanya diunduh saat membuka meeting, supaya halaman depan ringan
  const { meetingPage } = await import("./prejoin");
  if (location.pathname.includes(code)) cleanup = meetingPage(app, code);
}

addEventListener("popstate", () => void route());
void route();
