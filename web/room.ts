import {
  DisconnectReason, Room, RoomEvent, Track, VideoPresets,
  type Participant, type RemoteTrack, type TrackPublication,
} from "livekit-client";
import { api, type Admission, type Meeting } from "./api";
import { busy, copyLink, h, icon, initials, tint, toast, type Icon } from "./dom";
import type { Media } from "./prejoin";

interface Options { meeting: Meeting; isHost: boolean; media: Media }
type Exit = (title: string, text: string, retry: boolean) => void;
interface Tile {
  el: HTMLElement; video: HTMLVideoElement; avatar: HTMLElement; name: HTMLElement; mic: HTMLElement; track?: Track;
}

const roleOf = (p: Participant) => {
  try { return JSON.parse(p.metadata || "{}").role as string | undefined; } catch { return undefined; }
};
const nameOf = (p: Participant) => p.name || "Tamu";

export function startRoom(root: HTMLElement, a: Admission, opt: Options, exit: Exit): () => void {
  const { isHost } = opt;
  let meeting = opt.meeting;
  const base = `/meetings/${meeting.code}`;
  const room = new Room({
    // Dua opsi ini menghemat kuota: hanya video yang terlihat yang diunduh, sesuai ukuran tampilnya
    adaptiveStream: true,
    dynacast: true,
    videoCaptureDefaults: { resolution: VideoPresets.h540.resolution, deviceId: opt.media.camId },
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: opt.media.micId },
  });
  let closed = false;
  let pollTimer = 0;
  let syncQueued = false;
  let panel: "chat" | "people" | null = null;
  let unread = 0;
  let waiting: { id: string; name: string }[] = [];
  const tiles = new Map<string, Tile>();

  // ---- Kerangka ----
  const stage = h("div", { class: "stage" });
  const grid = h("div", { class: "grid" });
  const audio = h("div", { hidden: true });
  const banner = h("div", { class: "banner", role: "status", hidden: true });
  const side = h("aside", { class: "side", hidden: true });
  const soundBtn = h("button", { class: "btn sound", hidden: true, onclick: () => void room.startAudio() }, "Ketuk untuk menyalakan suara");

  const ctl = (name: Icon, label: string, onclick: (b: HTMLButtonElement) => void, cls = "") => {
    const b: HTMLButtonElement = h("button", { class: `ctl ${cls}`, onclick: () => onclick(b) });
    setCtl(b, name, label, label);
    return b;
  };
  function setCtl(b: HTMLButtonElement, name: Icon, label: string, aria: string) {
    b.replaceChildren(h("i", {}, icon(name)), h("span", {}, label));
    b.setAttribute("aria-label", aria);
  }
  const deviceFail = (what: string) => (e: Error) => {
    if (e.name === "NotAllowedError" && what === "layar") return; // pengguna membatalkan pilihan layar
    toast(`Gagal menyalakan ${what}. Periksa izin browser.`, "error");
  };
  const me = room.localParticipant;
  const micBtn = ctl("micOff", "Mik", (b) => busy(b, () => me.setMicrophoneEnabled(!me.isMicrophoneEnabled).catch(deviceFail("mikrofon"))));
  const camBtn = ctl("camOff", "Kamera", (b) => busy(b, () => me.setCameraEnabled(!me.isCameraEnabled).catch(deviceFail("kamera"))));
  const shareBtn = ctl("screen", "Bagikan", (b) => busy(b, () => me.setScreenShareEnabled(!me.isScreenShareEnabled, { audio: true }).catch(deviceFail("layar"))));
  shareBtn.hidden = !navigator.mediaDevices?.getDisplayMedia;
  const peopleBtn = ctl("people", "Peserta", () => toggle("people"));
  const chatBtn = ctl("chat", "Chat", () => toggle("chat"));
  const leaveBtn = ctl("leave", "Keluar", () => void leave(), "danger");

  const copy = () => copyLink(meeting.code);
  const clock = h("time", {});
  const tick = () => { clock.textContent = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }); };
  tick();
  const clockTimer = window.setInterval(tick, 5000);
  const invite = h("div", { class: "invite", hidden: true },
    h("div", { class: "grow" }, h("strong", {}, "Baru Anda di sini"), h("p", {}, "Kirim link ini supaya yang lain bisa bergabung."), h("code", {}, `${location.host}/m/${meeting.code}`)),
    h("button", { class: "btn", onclick: copy }, icon("link"), "Salin link undangan"));

  root.append(
    h("header", { class: "roominfo" }, clock, h("strong", {}, meeting.title),
      h("button", { class: "iconbtn", title: "Salin link", "aria-label": "Salin link", onclick: copy }, icon("link"))),
    h("div", { class: "body" }, h("div", { class: "videos" }, banner, stage, grid, invite, soundBtn), side),
    h("nav", { class: "controls", "aria-label": "Kontrol meeting" }, micBtn, camBtn, shareBtn, leaveBtn),
    h("div", { class: "tools" }, peopleBtn, chatBtn),
    audio,
  );

  // ---- Panel ----
  const log = h("div", { class: "log", role: "log" }, h("p", { class: "muted" }, "Pesan hanya terlihat oleh peserta yang sedang ada di meeting dan tidak disimpan."));
  const msg = h("input", { placeholder: "Tulis pesan", maxLength: 2000, "aria-label": "Pesan", autocomplete: "off" });
  const chat = h("div", { class: "pane" }, log,
    h("form", {
      class: "send",
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const text = msg.value.trim();
        if (!text) return;
        msg.value = "";
        try {
          await me.publishData(new TextEncoder().encode(JSON.stringify({ text })), { reliable: true, topic: "chat" });
          addMessage("Anda", text);
        } catch {
          msg.value = text;
          toast("Pesan gagal dikirim. Coba lagi.", "error");
        }
      },
    }, msg, h("button", { class: "btn" }, "Kirim")));
  const people = h("div", { class: "pane people" });

  function addMessage(from: string, text: string) {
    const time = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    log.append(h("div", { class: "msg" }, h("small", {}, `${from} · ${time}`), h("p", {}, text)));
    log.scrollTop = log.scrollHeight;
  }
  function toggle(p: "chat" | "people") {
    panel = panel === p ? null : p;
    side.hidden = !panel;
    if (panel) {
      side.replaceChildren(
        h("div", { class: "sidehead" }, h("h2", {}, panel === "chat" ? "Chat" : "Peserta"),
          h("button", { class: "iconbtn", "aria-label": "Tutup panel", onclick: () => toggle(p) }, icon("close"))),
        panel === "chat" ? chat : people);
    }
    if (panel === "chat") { unread = 0; msg.focus(); log.scrollTop = log.scrollHeight; }
    queueSync();
  }

  const small = (label: string, fn: () => Promise<unknown>, cls = "", aria = label) => {
    const b: HTMLButtonElement = h("button", { class: `btn quiet small ${cls}`, "aria-label": aria, onclick: () => busy(b, fn) }, label);
    return b;
  };
  function paintPeople() {
    const all: Participant[] = [me, ...room.remoteParticipants.values()];
    const setting = (label: string, key: "locked" | "waiting_room") => {
      const box = h("input", {
        type: "checkbox", checked: meeting[key],
        onchange: async () => {
          box.disabled = true;
          try { meeting = await api<Meeting>(base, { [key]: box.checked }, "PATCH"); }
          catch (e) { toast((e as Error).message, "error"); }
          paintPeople();
          void poll();
        },
      });
      return h("label", { class: "check" }, box, label);
    };
    people.replaceChildren(...[
      isHost && waiting.length > 0 && h("section", {}, h("h3", {}, `Menunggu izin (${waiting.length})`),
        h("ul", {}, ...waiting.map((w) => h("li", {}, h("span", { class: "grow" }, w.name),
          small("Izinkan", () => decide(w.id, true), "ok", `Izinkan ${w.name}`),
          small("Tolak", () => decide(w.id, false), "", `Tolak ${w.name}`))))),
      h("section", {}, h("h3", {}, `Di meeting (${all.length})`),
        h("ul", {}, ...all.map((p) => h("li", {},
          h("span", { class: `dot ${tint(p.identity)}`, "aria-hidden": "true" }, initials(nameOf(p))),
          h("span", { class: "grow" }, nameOf(p), p === me ? " (Anda)" : "", roleOf(p) === "host" ? h("em", {}, "Host") : ""),
          h("span", { class: p.isMicrophoneEnabled ? "state" : "state off", title: p.isMicrophoneEnabled ? "Mikrofon menyala" : "Mikrofon mati" }, icon(p.isMicrophoneEnabled ? "mic" : "micOff")),
          isHost && p !== me && p.isMicrophoneEnabled && small("Bisukan", () => api(`${base}/mute`, { identity: p.identity }), "", `Bisukan ${nameOf(p)}`),
          isHost && p !== me && small("Keluarkan", async () => {
            if (confirm(`Keluarkan ${nameOf(p)} dari meeting?`)) await api(`${base}/remove`, { identity: p.identity });
          }, "", `Keluarkan ${nameOf(p)}`))))),
      isHost && h("section", {}, h("h3", {}, "Kontrol host"),
        setting("Ruang tunggu untuk tamu", "waiting_room"),
        setting("Kunci meeting dari tamu baru", "locked"),
        small("Bisukan semua peserta", async () => {
          const r = await api<{ muted: number }>(`${base}/mute`, {});
          toast(r.muted ? `${r.muted} mikrofon dibisukan.` : "Semua mikrofon peserta sudah mati.");
        }),
        small("Akhiri untuk semua", async () => {
          if (!confirm("Akhiri meeting untuk semua peserta? Link ini tidak bisa dipakai lagi.")) return;
          await api(`${base}/end`, {});
          finish("Meeting berakhir", "Anda mengakhiri meeting untuk semua peserta.", false);
        }, "danger")),
    ].filter((x): x is HTMLElement => !!x));
  }

  async function decide(id: string, admit: boolean) {
    await api(`${base}/waiting/${id}`, { admit });
    waiting = waiting.filter((w) => w.id !== id);
    queueSync();
  }
  async function poll() {
    if (!isHost || closed) return;
    clearTimeout(pollTimer);
    // Daftar tetap dicek saat ruang tunggu dimatikan selama masih ada yang mengantre
    if (meeting.waiting_room || waiting.length) {
      try {
        const next = await api<typeof waiting>(`${base}/waiting`);
        if (closed) return;
        const fresh = next.filter((n) => !waiting.some((w) => w.id === n.id));
        if (fresh.length && panel !== "people") toast(`${fresh.map((f) => f.name).join(", ")} menunggu izin masuk.`);
        const changed = JSON.stringify(next) !== JSON.stringify(waiting);
        waiting = next;
        if (changed) queueSync();
      } catch { /* dicoba lagi di putaran berikutnya */ }
    }
    clearTimeout(pollTimer);
    if (!closed) pollTimer = window.setTimeout(poll, 4000);
  }

  // ---- Video ----
  function makeTile(): Tile {
    const video = h("video", { autoplay: true, playsInline: true, muted: true });
    const avatar = h("div", { class: "avatar", "aria-hidden": "true" });
    const name = h("span", {});
    const mic = h("span", { class: "tilemic" });
    return { el: h("div", { class: "tile" }, avatar, video, h("div", { class: "label" }, mic, name)), video, avatar, name, mic };
  }
  function show(key: string, p: Participant, pub: TrackPublication | undefined, screen: boolean, parent: HTMLElement) {
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = makeTile()));
    if (t.el.parentElement !== parent) parent.append(t.el);
    const track = pub && !pub.isMuted ? pub.track : undefined;
    if (t.track !== track) {
      t.track?.detach(t.video);
      track?.attach(t.video);
      t.video.muted = true; // suara diputar lewat elemen audio terpisah
      t.track = track;
    }
    t.video.hidden = !track;
    t.avatar.hidden = !!track;
    t.avatar.textContent = initials(nameOf(p));
    if (!screen) t.el.classList.add(tint(p.identity));
    t.video.classList.toggle("mirror", p === me && !screen);
    t.name.textContent = screen ? `Layar ${p === me ? "Anda" : nameOf(p)}` : p === me ? `${nameOf(p)} (Anda)` : nameOf(p);
    t.mic.replaceChildren(...(!screen && !p.isMicrophoneEnabled ? [icon("micOff")] : []));
    t.el.classList.toggle("speaking", !screen && p.isSpeaking);
    t.el.classList.toggle("screen", screen);
  }
  function queueSync() {
    if (syncQueued) return;
    syncQueued = true;
    setTimeout(() => { syncQueued = false; if (!closed) sync(); }, 30);
  }
  function sync() {
    const all: Participant[] = [me, ...room.remoteParticipants.values()];
    const live = new Set<string>();
    for (const p of all) {
      const share = p.getTrackPublication(Track.Source.ScreenShare);
      if (share?.track) {
        const k = `${p.identity}:screen`;
        live.add(k);
        show(k, p, share, true, stage);
      }
      const k = `${p.identity}:cam`;
      live.add(k);
      show(k, p, p.getTrackPublication(Track.Source.Camera), false, grid);
    }
    for (const [k, t] of tiles) {
      if (live.has(k)) continue;
      t.track?.detach(t.video);
      t.el.remove();
      tiles.delete(k);
    }
    stage.hidden = !stage.childElementCount;
    root.classList.toggle("sharing", !stage.hidden);
    invite.hidden = room.remoteParticipants.size > 0 || !stage.hidden || waiting.length > 0;
    layout();

    const mic = me.isMicrophoneEnabled, cam = me.isCameraEnabled, share = me.isScreenShareEnabled;
    setCtl(micBtn, mic ? "mic" : "micOff", "Mik", mic ? "Matikan mikrofon" : "Nyalakan mikrofon");
    setCtl(camBtn, cam ? "cam" : "camOff", "Kamera", cam ? "Matikan kamera" : "Nyalakan kamera");
    setCtl(shareBtn, "screen", share ? "Berhenti" : "Bagikan", share ? "Berhenti berbagi layar" : "Bagikan layar");
    micBtn.classList.toggle("off", !mic);
    camBtn.classList.toggle("off", !cam);
    shareBtn.classList.toggle("on", share);
    peopleBtn.classList.toggle("on", panel === "people");
    chatBtn.classList.toggle("on", panel === "chat");
    peopleBtn.dataset.badge = waiting.length ? String(waiting.length) : "";
    chatBtn.dataset.badge = unread ? String(unread) : "";
    if (panel === "people") paintPeople();
  }
  /** Pilih jumlah kolom yang membuat kotak 16:9 sebesar mungkin. */
  function layout() {
    if (!stage.hidden) { grid.style.gridTemplateColumns = ""; return; }
    const n = grid.childElementCount, gap = 8, w = grid.clientWidth - 16, ht = grid.clientHeight - 16;
    if (!n || w <= 0) return;
    let best = { cols: 1, width: 0 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const width = Math.min((w - gap * (cols - 1)) / cols, (((ht - gap * (rows - 1)) / rows) * 16) / 9);
      if (width > best.width) best = { cols, width };
    }
    // Di layar kecil dengan banyak orang, lebih baik bisa digulir daripada terlalu mungil
    const min = Math.min(150, (w - gap) / 2);
    if (best.width < min) best = { cols: Math.max(1, Math.floor((w + gap) / (min + gap))), width: min };
    grid.style.gridTemplateColumns = `repeat(${best.cols}, ${Math.floor(best.width)}px)`;
  }
  const resize = new ResizeObserver(layout);
  resize.observe(grid);

  // ---- Peristiwa ----
  for (const ev of [
    RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
    RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.ActiveSpeakersChanged,
    RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.ParticipantMetadataChanged,
  ] as const) room.on(ev, queueSync);
  room
    .on(RoomEvent.TrackSubscribed, (t: RemoteTrack) => {
      if (t.kind === Track.Kind.Audio) audio.append(t.attach());
      queueSync();
    })
    .on(RoomEvent.TrackUnsubscribed, (t: RemoteTrack) => {
      if (t.kind === Track.Kind.Audio) t.detach().forEach((e) => e.remove());
      queueSync();
    })
    .on(RoomEvent.DataReceived, (data, p, _kind, topic) => {
      if (topic !== "chat" || !p) return;
      let text: unknown;
      try { text = JSON.parse(new TextDecoder().decode(data)).text; } catch { return; }
      if (typeof text !== "string" || !text) return;
      addMessage(nameOf(p), text.slice(0, 2000));
      if (panel !== "chat") { unread++; queueSync(); }
    })
    .on(RoomEvent.AudioPlaybackStatusChanged, () => { soundBtn.hidden = room.canPlaybackAudio; })
    .on(RoomEvent.Reconnecting, () => setBanner("Koneksi terputus. Menyambung ulang…"))
    .on(RoomEvent.Reconnected, () => { setBanner(""); queueSync(); })
    .on(RoomEvent.Disconnected, (reason) => {
      if (closed) return;
      if (reason === DisconnectReason.PARTICIPANT_REMOVED) finish("Anda dikeluarkan", "Host mengeluarkan Anda dari meeting ini.", false);
      else if (reason === DisconnectReason.ROOM_DELETED) finish("Meeting berakhir", "Host mengakhiri meeting untuk semua peserta.", false);
      else if (reason === DisconnectReason.DUPLICATE_IDENTITY) finish("Terbuka di tab lain", "Anda bergabung ke meeting ini dari tab lain.", true);
      else finish("Koneksi terputus", "Sambungan ke meeting terputus. Periksa internet Anda, lalu gabung lagi.", true);
    });

  function setBanner(text: string) {
    banner.textContent = text;
    banner.hidden = !text;
  }
  function cleanup() {
    if (closed) return;
    closed = true;
    clearTimeout(pollTimer);
    clearInterval(clockTimer);
    resize.disconnect();
    void room.disconnect();
  }
  function finish(title: string, text: string, retry: boolean) {
    cleanup();
    exit(title, text, retry);
  }
  async function leave() {
    finish("Anda sudah keluar", isHost ? "Meeting tetap berjalan untuk peserta lain. Untuk menutupnya, gabung lagi lalu pilih Akhiri untuk semua." : "Terima kasih sudah bergabung.", true);
  }

  setBanner("Menyambungkan…");
  void (async () => {
    try {
      await room.connect(a.url, a.token);
    } catch (e) {
      console.error(e);
      if (!closed) finish("Gagal masuk ke meeting", "Tidak bisa terhubung ke server video. Meeting mungkin penuh, atau jaringan Anda memblokir panggilan video.", true);
      return;
    }
    if (closed) return;
    setBanner("");
    soundBtn.hidden = room.canPlaybackAudio;
    queueSync();
    void poll();
    if (opt.media.mic) await me.setMicrophoneEnabled(true).catch(deviceFail("mikrofon"));
    if (opt.media.cam && !closed) await me.setCameraEnabled(true).catch(deviceFail("kamera"));
    queueSync();
  })();

  return cleanup;
}
