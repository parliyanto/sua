import { BRAND } from "./brand";
import { api, type Meeting } from "./api";
import { busy, copyLink, h, icon } from "./dom";
import { go } from "./main";

export function brand() {
  return h("a", { class: "brand", href: "/" }, h("img", { src: "/icon.svg", alt: "", width: 40, height: 40 }), BRAND);
}

export function field(label: string, props: Record<string, unknown>) {
  const input = h("input", props);
  return { input, el: h("label", { class: "field" }, h("span", {}, label), input) };
}

export async function home(root: HTMLElement) {
  document.title = `${BRAND}: rapat video lewat browser`;
  const list = h("section", { class: "list" });

  const code = field("Kode atau link meeting", {
    placeholder: "abc-defg-hij", required: true, autocomplete: "off", autocapitalize: "none", spellcheck: false,
  });
  const joinForm = h(
    "form",
    {
      class: "join",
      onsubmit: (e: Event) => {
        e.preventDefault();
        const letters = (code.input.value.toLowerCase().split("/m/").pop() ?? "").split(/[?#/]/)[0].replace(/[^a-z]/g, "");
        if (letters.length !== 10) {
          code.input.setCustomValidity("Kode meeting terdiri dari 10 huruf, contohnya abc-defg-hij.");
          code.input.reportValidity();
          return;
        }
        go(`/m/${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7)}`);
      },
    },
    code.el,
    h("button", { class: "btn quiet" }, "Gabung"),
  );
  code.input.addEventListener("input", () => code.input.setCustomValidity(""));

  root.append(
    h("header", { class: "top" }, brand()),
    h(
      "main",
      { class: "home" },
      h(
        "div",
        { class: "intro" },
        h("h1", {}, "Kirim link, langsung bersua."),
        h("p", {}, "Rapat, kelas, atau kangen-kangenan lewat video. Tanpa akun, tanpa instal aplikasi."),
        h("div", { class: "card" }, newMeeting(), joinForm),
      ),
      h("img", { class: "hero", src: "/hero.svg", alt: "", width: 600, height: 540 }),
      list,
    ),
  );

  const meetings = await api<Meeting[]>("/meetings").catch(() => []); // halaman tetap berguna tanpa daftar ini
  if (!meetings.length) return;
  const date = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" });
  list.append(
    h("h2", {}, "Meeting Anda"),
    h("p", { class: "muted" }, "Hanya browser ini yang menjadi host untuk meeting berikut."),
    h(
      "ul",
      {},
      ...meetings.map((m) =>
        h(
          "li",
          {},
          h("div", { class: "grow" }, h("strong", {}, m.title), h("small", {}, `${m.code} · dibuat ${date.format(m.created_at * 1000)}`)),
          h("button", { class: "btn quiet", onclick: () => copyLink(m.code), "aria-label": `Salin link ${m.title}` }, icon("link"), "Salin link"),
          h("button", { class: "btn", onclick: () => go(`/m/${m.code}`), "aria-label": `Buka ${m.title}` }, "Buka", icon("arrow")),
        ),
      ),
    ),
  );
}

function newMeeting() {
  const title = field("Judul meeting (opsional)", { maxLength: 100, placeholder: "Misalnya: Rapat Senin" });
  const waiting = h("input", { type: "checkbox", checked: true });
  const submit = h("button", { class: "btn" }, icon("plus"), "Buat meeting");
  return h(
    "form",
    {
      class: "new",
      onsubmit: (e: Event) => {
        e.preventDefault();
        void busy(submit, async () => {
          const m = await api<{ code: string }>("/meetings", { title: title.input.value, waiting_room: waiting.checked });
          go(`/m/${m.code}`);
        });
      },
    },
    title.el,
    submit,
    h("label", { class: "check" }, waiting, "Tamu menunggu sampai saya izinkan masuk"),
  );
}
