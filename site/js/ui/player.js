// The player bar at the bottom: the selected narration, its audio and its two downloads.
const $ = (id) => document.getElementById(id);
const HINT = "Select a narration on the shelf to play it.";

/** A download name from the title: letters, digits, spaces, "_" and "-" only. */
const fileBase = (title) => title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "narration";

export function createPlayer() {
  const title = $("player-title");
  const audio = $("audio");
  const m4aLink = $("download-m4a");
  const wavLink = $("download-wav");
  /** @type {string[]} the object URLs in use */
  let urls = [];

  const revoke = (list) => { for (const url of list) URL.revokeObjectURL(url); };

  return {
    /** @param {{ title: string, m4a: Blob, wav: Blob, play?: boolean }} narration */
    show({ title: name, m4a, wav, play = false }) {
      const old = urls;
      const m4aUrl = URL.createObjectURL(new Blob([m4a], { type: "audio/mp4" }));
      const wavUrl = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
      urls = [m4aUrl, wavUrl];
      const base = fileBase(name);

      title.textContent = name;
      title.classList.remove("muted");
      audio.src = m4aUrl;
      audio.hidden = false;
      m4aLink.href = m4aUrl;
      m4aLink.download = `${base}.m4a`;
      wavLink.href = wavUrl;
      wavLink.download = `${base}.wav`;
      m4aLink.hidden = wavLink.hidden = false;
      revoke(old);
      if (play) audio.play().catch(() => {});
    },

    clear() {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audio.hidden = true;
      for (const link of [m4aLink, wavLink]) {
        link.removeAttribute("href");
        link.hidden = true;
      }
      revoke(urls);
      urls = [];
      title.textContent = HINT;
      title.classList.add("muted");
    },
  };
}
