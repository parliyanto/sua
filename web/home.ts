import { api, type Meeting, type User } from "./api";
import { busy, copyLink, h, icon } from "./dom";
import { go } from "./main";

export function brand() {
  return h("a", { class: "brand", href: "/" }, h("img", { src: "/icon.svg", alt: "", width: 28, height: 28 }), "Ruang Temu");
}

export function field(label: string, props: Record<string, unknown>) {
  const input = h("input", props);
  return { input, el: h("label", { class: "field" }, h("span", {}, label), input) };
}

export async function home(root: HTMLElement) {
  document.title = "Ruang Temu";
  const account = h("div", { class: "account" });
  const side = h("section", { class: "card" }, h("p", { class: "muted" }, "Memuat…"));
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
    h("button", { class: "btn" }, "Gabung"),
  );
  code.input.addEventListener("input", () => code.input.setCustomValidity(""));

  root.append(
    h("header", { class: "top" }, brand(), account),
    h(
      "main",
      { class: "home" },
      h(
        "div",
        { class: "intro" },
        h("h1", {}, "Rapat video, cukup dari browser"),
        h("p", {}, "Buat meeting, kirim linknya, dan tamu bisa langsung gabung tanpa akun atau instal aplikasi."),
        joinForm,
      ),
      side,
      list,
    ),
  );

  try {
    const me = await api<{ user: User | null; allow_signup: boolean }>("/me");
    if (me.user) await showHost(me.user, account, side, list);
    else showAuth(side, me.allow_signup);
  } catch (e) {
    side.replaceChildren(
      h("p", { role: "alert" }, (e as Error).message),
      h("button", { class: "btn quiet", onclick: () => location.reload() }, "Coba lagi"),
    );
  }
}

function showAuth(side: HTMLElement, allowSignup: boolean, signup = false) {
  const name = field("Nama", { required: true, maxLength: 60, autocomplete: "name" });
  const email = field("Email", { type: "email", required: true, maxLength: 200, autocomplete: "email" });
  const pass = field(signup ? "Password (minimal 8 karakter)" : "Password", {
    type: "password", required: true, minLength: signup ? 8 : 1, maxLength: 200,
    autocomplete: signup ? "new-password" : "current-password",
  });
  const submit = h("button", { class: "btn" }, signup ? "Buat akun" : "Masuk");
  side.replaceChildren(
    h("h2", {}, signup ? "Buat akun host" : "Masuk sebagai host"),
    h("p", { class: "muted" }, "Akun hanya diperlukan untuk membuat meeting."),
    h(
      "form",
      {
        onsubmit: (e: Event) => {
          e.preventDefault();
          void busy(submit, async () => {
            const body = { name: name.input.value, email: email.input.value, password: pass.input.value };
            await api(signup ? "/auth/signup" : "/auth/login", body);
            go("/");
          });
        },
      },
      signup && name.el,
      email.el,
      pass.el,
      submit,
    ),
    allowSignup &&
      h(
        "button",
        { class: "textlink", type: "button", onclick: () => showAuth(side, allowSignup, !signup) },
        signup ? "Sudah punya akun? Masuk" : "Belum punya akun? Daftar",
      ) || "",
  );
}

async function showHost(user: User, account: HTMLElement, side: HTMLElement, list: HTMLElement) {
  const out = h("button", { class: "btn quiet", onclick: () => busy(out, async () => { await api("/auth/logout", {}); go("/"); }) }, "Keluar");
  account.append(h("span", {}, user.name), out);

  const title = field("Judul (opsional)", { maxLength: 100, placeholder: `Meeting ${user.name}` });
  const waiting = h("input", { type: "checkbox", checked: true });
  const submit = h("button", { class: "btn" }, "Buat meeting");
  side.replaceChildren(
    h("h2", {}, "Meeting baru"),
    h(
      "form",
      {
        onsubmit: (e: Event) => {
          e.preventDefault();
          void busy(submit, async () => {
            const m = await api<{ code: string }>("/meetings", { title: title.input.value, waiting_room: waiting.checked });
            go(`/m/${m.code}`);
          });
        },
      },
      title.el,
      h("label", { class: "check" }, waiting, "Tamu menunggu sampai saya izinkan masuk"),
      submit,
    ),
  );

  const meetings = await api<Meeting[]>("/meetings");
  list.append(h("h2", {}, "Meeting Anda"));
  if (!meetings.length) {
    list.append(h("p", { class: "muted" }, "Belum ada meeting. Meeting yang Anda buat akan muncul di sini sampai diakhiri."));
    return;
  }
  const date = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" });
  list.append(
    h(
      "ul",
      {},
      ...meetings.map((m) =>
        h(
          "li",
          {},
          h("div", { class: "grow" }, h("strong", {}, m.title), h("small", {}, `${m.code} · dibuat ${date.format(m.created_at * 1000)}`)),
          h("button", { class: "btn quiet", onclick: () => copyLink(m.code), "aria-label": `Salin link ${m.title}` }, icon("link"), "Salin link"),
          h("button", { class: "btn quiet", onclick: () => go(`/m/${m.code}`), "aria-label": `Buka ${m.title}` }, "Buka"),
        ),
      ),
    ),
  );
}
