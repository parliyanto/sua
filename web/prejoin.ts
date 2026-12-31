import { createLocalAudioTrack, createLocalVideoTrack, type LocalTrack } from "livekit-client";
import { api, ApiError, type Admission, type JoinResult, type Meeting } from "./api";
import { busy, copyLink, h, icon, toast } from "./dom";
import { brand, field } from "./home";
import { go } from "./main";
import { startRoom } from "./room";

export interface Media { mic: boolean; cam: boolean; micId?: string; camId?: string }
interface Info { meeting: Meeting; is_host: boolean; name: string | null }
interface Ticket { request_id: string; secret: string }

const store = {
  get: (s: Storage, k: string) => { try { return s.getItem(k); } catch { return null; } },
  set: (s: Storage, k: string, v: string) => { try { s.setItem(k, v); } catch { /* mode privat */ } },
};

function mediaError(e: unknown, what: string) {
  const n = (e as Error)?.name;
  if (n === "NotAllowedError") return `Izin ${what} ditolak. Aktifkan lewat ikon di sebelah alamat situs.`;
  if (n === "NotFoundError") return `${what[0].toUpperCase()}${what.slice(1)} tidak ditemukan.`;
  if (n === "NotReadableError") return `${what[0].toUpperCase()}${what.slice(1)} sedang dipakai aplikasi lain.`;
  return `Gagal membuka ${what}.`;
}

/** Halaman /m/kode: cek perangkat, ruang tunggu, lalu ruangan. Mengembalikan fungsi pembersih. */
export function meetingPage(root: HTMLElement, code: string): () => void {
  let alive = true;
  let stop: (() => void) | undefined;
  const swap = (el: HTMLElement, onStop?: () => void) => {
    stop?.();
    stop = onStop;
    root.replaceChildren(el);
  };
  const shell = (...c: (Node | string)[]) =>
    h("div", {}, h("header", { class: "top" }, brand()), h("main", { class: "notice" }, ...c));

  function message(title: string, text: string, retry = false) {
    swap(shell(
      h("h1", {}, title),
      h("p", {}, text),
      h("div", { class: "row" },
        retry && h("button", { class: "btn", onclick: () => void load() }, "Gabung lagi"),
        h("button", { class: "btn quiet", onclick: () => go("/") }, "Ke halaman depan")),
    ));
  }

  async function load() {
    swap(shell(h("p", { class: "muted" }, "Memuat meeting…")));
    try {
      const info = await api<Info>(`/meetings/${code}`);
      if (alive) prejoin(info);
    } catch (e) {
      if (alive) message("Tidak bisa membuka meeting", (e as Error).message, (e as ApiError).status !== 404 && (e as ApiError).status !== 410);
    }
  }

  function prejoin(info: Info) {
    document.title = `${info.meeting.title} · Ruang Temu`;
    const media: Media = { mic: true, cam: true };
    const tracks: { mic?: LocalTrack; cam?: LocalTrack } = {};
    let closed = false;
    const video = h("video", { autoplay: true, muted: true, playsInline: true, class: "mirror" });
    const off = h("p", {}, "Menyalakan kamera…");
    const hint = h("p", { class: "muted", role: "status" });
    const problems: { mic?: string; cam?: string } = {};
    const micSel = h("select", { onchange: () => { media.micId = micSel.value; void open("mic"); } });
    const camSel = h("select", { onchange: () => { media.camId = camSel.value; void open("cam"); } });
    const micBtn = h("button", { type: "button", class: "round", onclick: () => toggle("mic") });
    const camBtn = h("button", { type: "button", class: "round", onclick: () => toggle("cam") });

    function paint() {
      for (const [k, b, label] of [["mic", micBtn, "mikrofon"], ["cam", camBtn, "kamera"]] as const) {
        b.replaceChildren(icon(media[k] ? k : `${k}Off`));
        b.classList.toggle("off", !media[k]);
        b.setAttribute("aria-label", `${media[k] ? "Matikan" : "Nyalakan"} ${label}`);
      }
      video.hidden = !tracks.cam;
      off.hidden = !!tracks.cam;
      if (!media.cam) off.textContent = "Kamera mati";
      hint.textContent = [problems.cam, problems.mic].filter(Boolean).join(" ");
    }
    async function devices() {
      const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
      for (const [sel, kind, k] of [[micSel, "audioinput", "mic"], [camSel, "videoinput", "cam"]] as const) {
        const list = all.filter((d) => d.kind === kind && d.deviceId);
        const now = tracks[k]?.mediaStreamTrack.getSettings().deviceId ?? sel.value;
        sel.replaceChildren(...list.map((d, i) => h("option", { value: d.deviceId, selected: d.deviceId === now }, d.label || `Perangkat ${i + 1}`)));
        sel.disabled = !list.length;
        if (!list.length) sel.append(h("option", {}, "Tidak ada perangkat"));
      }
    }
    async function open(k: "mic" | "cam") {
      tracks[k]?.stop();
      tracks[k] = undefined;
      problems[k] = undefined;
      try {
        const t = k === "mic"
          ? await createLocalAudioTrack({ deviceId: media.micId })
          : await createLocalVideoTrack({ deviceId: media.camId });
        if (closed || !media[k]) return t.stop();
        (tracks[k] as LocalTrack | undefined)?.stop(); // bisa terisi oleh klik lain selama menunggu
        tracks[k] = t;
        if (k === "cam") t.attach(video);
      } catch (e) {
        if (closed) return;
        media[k] = false;
        problems[k] = mediaError(e, k === "mic" ? "mikrofon" : "kamera");
      }
      paint();
    }
    async function toggle(k: "mic" | "cam") {
      media[k] = !media[k];
      if (media[k]) {
        if (k === "cam") off.textContent = "Menyalakan kamera…";
        paint();
        await open(k);
        await devices();
      } else {
        tracks[k]?.stop();
        tracks[k] = undefined;
        paint();
      }
    }

    const name = field("Nama Anda", {
      required: true, maxLength: 60, autocomplete: "name",
      value: info.name ?? store.get(localStorage, "rt_name") ?? "",
    });
    const submit = h("button", { class: "btn big" }, info.is_host ? "Mulai meeting" : "Gabung sekarang");
    const page = h("div", {},
      h("header", { class: "top" }, brand()),
      h("main", { class: "prejoin" },
        h("div", {},
          h("div", { class: "preview" }, video, off, h("div", { class: "row center" }, micBtn, camBtn)),
          hint),
        h("form", {
          onsubmit: (e: Event) => {
            e.preventDefault();
            void busy(submit, async () => {
              store.set(localStorage, "rt_name", name.input.value);
              const r = await requestJoin(name.input.value);
              if (!alive || closed) return;
              if (r.status === "admitted") enter(r, info, media);
              else lobby(info, media);
            });
          },
        },
          h("h1", {}, info.meeting.title),
          h("p", { class: "muted" }, code, " ", h("button", { type: "button", class: "textlink", onclick: () => copyLink(code) }, "Salin link")),
          name.el,
          h("label", { class: "field" }, h("span", {}, "Mikrofon"), micSel),
          h("label", { class: "field" }, h("span", {}, "Kamera"), camSel),
          submit,
          !info.is_host && info.meeting.waiting_room && h("p", { class: "muted" }, "Host akan mengizinkan Anda masuk."))));
    swap(page, () => {
      closed = true;
      tracks.mic?.stop();
      tracks.cam?.stop();
    });
    paint();
    // Satu per satu, supaya kamera tetap menyala walau mikrofon bermasalah
    void open("cam").then(() => open("mic")).then(devices);
  }

  /** Tiket disimpan per tab, supaya refresh tidak membuat tamu mengantre ulang. */
  async function requestJoin(name: string): Promise<JoinResult> {
    const key = `rt_ticket_${code}`;
    const old = store.get(sessionStorage, key);
    if (old) {
      const r = await api<JoinResult>(`/meetings/${code}/join/status`, JSON.parse(old)).catch((e: ApiError) => {
        if (e.status === 404) return null;
        throw e;
      });
      if (r?.status === "admitted" || r?.status === "waiting") return r;
    }
    const r = await api<JoinResult>(`/meetings/${code}/join`, { name });
    if (r.request_id) store.set(sessionStorage, key, JSON.stringify({ request_id: r.request_id, secret: r.secret }));
    return r;
  }

  function lobby(info: Info, media: Media) {
    const ticket = JSON.parse(store.get(sessionStorage, `rt_ticket_${code}`) ?? "null") as Ticket | null;
    if (!ticket) return message("Penyimpanan browser diblokir", "Izinkan penyimpanan situs, lalu coba gabung lagi.", true);
    let timer = 0;
    let done = false;
    swap(shell(
      h("div", { class: "pulse", "aria-hidden": "true" }),
      h("h1", {}, "Menunggu izin host"),
      h("p", { role: "status" }, `Anda akan otomatis masuk ke "${info.meeting.title}" begitu host mengizinkan.`),
      h("button", { class: "btn quiet", onclick: () => go("/") }, "Batal"),
    ), () => { done = true; clearTimeout(timer); });
    const poll = async () => {
      try {
        const r = await api<JoinResult>(`/meetings/${code}/join/status`, ticket);
        if (done) return;
        if (r.status === "admitted") return enter(r, info, media);
        if (r.status !== "waiting") return message("Belum bisa masuk", "Host tidak mengizinkan Anda masuk ke meeting ini.");
      } catch (e) {
        if (done) return;
        const s = (e as ApiError).status;
        if (s === 410 || s === 404) return message("Meeting berakhir", (e as Error).message);
      }
      timer = window.setTimeout(poll, 3000);
    };
    timer = window.setTimeout(poll, 3000);
  }

  function enter(a: Admission, info: Info, media: Media) {
    const el = h("div", { class: "room" });
    swap(el);
    stop = startRoom(el, a, { meeting: info.meeting, isHost: info.is_host, media }, (title, text, retry) => {
      if (alive) message(title, text, retry);
    });
  }

  if (!navigator.mediaDevices) toast("Browser ini tidak mengizinkan kamera. Buka lewat HTTPS dengan browser terbaru.", "error");
  void load();
  return () => { alive = false; stop?.(); };
}
