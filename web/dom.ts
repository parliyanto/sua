type Props = Record<string, unknown>;
type Child = Node | string | null | undefined | false;

/** Pembuat elemen kecil. Teks selalu masuk sebagai teks, tidak pernah sebagai HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k in el && !k.includes("-")) (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

const PATHS = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micOff: '<path d="M9 9v2a3 3 0 0 0 4.5 2.6M15 11V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 10.6 6M19 11a7 7 0 0 1-.6 2.8M12 18v3M4 3l16 18"/>',
  cam: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="m15 11 6-4v10l-6-4z"/>',
  camOff: '<path d="M10 6h3a2 2 0 0 1 2 2v3l6-4v10l-2.5-1.7M15 15v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2M4 3l16 18"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 13V7m-3 3 3-3 3 3"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
  leave: '<path d="M3 14c5-5 13-5 18 0l-2.5 3-4-1.7V12.500a12 12 0 0 0-5 0v2.800L5.500 17z"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
} as const;
export type Icon = keyof typeof PATHS;

export function icon(name: Icon): SVGElement {
  const t = document.createElement("template");
  t.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return t.content.firstElementChild as SVGElement;
}

export function toast(msg: string, kind: "info" | "error" = "info") {
  const el = h("div", { class: `toast ${kind}` }, msg);
  document.getElementById("toasts")!.append(el);
  setTimeout(() => el.remove(), 5000);
}

export async function copyLink(code: string) {
  const url = `${location.origin}/m/${code}`;
  try {
    await navigator.clipboard.writeText(url);
    toast("Link meeting disalin.");
  } catch {
    prompt("Salin link ini:", url);
  }
}

/** Jalankan aksi tombol: cegah klik ganda dan tampilkan pesan bila gagal. */
export async function busy(btn: HTMLButtonElement, fn: () => Promise<unknown>) {
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    await fn();
  } catch (e) {
    toast(e instanceof Error ? e.message : "Terjadi kesalahan.", "error");
  } finally {
    btn.disabled = false;
  }
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() || "?";
}
