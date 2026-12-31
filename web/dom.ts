import mic from "lucide-static/icons/mic.svg?raw";
import micOff from "lucide-static/icons/mic-off.svg?raw";
import cam from "lucide-static/icons/video.svg?raw";
import camOff from "lucide-static/icons/video-off.svg?raw";
import screen from "lucide-static/icons/screen-share.svg?raw";
import chat from "lucide-static/icons/message-circle.svg?raw";
import people from "lucide-static/icons/users.svg?raw";
import leave from "lucide-static/icons/phone-off.svg?raw";
import link from "lucide-static/icons/link.svg?raw";
import close from "lucide-static/icons/x.svg?raw";
import plus from "lucide-static/icons/plus.svg?raw";
import arrow from "lucide-static/icons/arrow-right.svg?raw";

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

const ICONS = { mic, micOff, cam, camOff, screen, chat, people, leave, link, close, plus, arrow };
export type Icon = keyof typeof ICONS;

export function icon(name: Icon): SVGElement {
  const t = document.createElement("template");
  t.innerHTML = ICONS[name];
  const svg = t.content.firstElementChild as SVGElement;
  svg.setAttribute("aria-hidden", "true");
  return svg;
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

/** Penyimpanan browser yang tidak menggagalkan halaman saat diblokir. */
export const store = {
  get: (s: Storage, k: string) => { try { return s.getItem(k); } catch { return null; } },
  set: (s: Storage, k: string, v: string) => { try { s.setItem(k, v); } catch { /* mode privat */ } },
};

/** Warna tetap per orang, supaya mudah dikenali di grid. */
export function tint(id: string) {
  let n = 0;
  for (const c of id) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return `tint${n % 6}`;
}
