// The welcome panel of the empty book view: open until the person closes it, and the close is remembered.
export const WELCOME_KEY = "wasmvoice.welcome";

/**
 * @param {{ storage: Pick<Storage, "getItem" | "setItem">, root: HTMLElement, panel: HTMLElement, close: HTMLElement }} parts
 * @returns {{ isOpen: () => boolean }}
 */
export function createWelcome({ storage, root, panel, close }) {
  let open = true;
  try { open = storage.getItem(WELCOME_KEY) !== "closed"; } catch { /* storage denied: show it */ }
  const show = (on) => {
    open = on;
    panel.hidden = !on;
    if (on) root.classList.add("welcome-open"); else root.classList.remove("welcome-open");
  };
  show(open);
  close.onclick = () => {
    show(false);
    try { storage.setItem(WELCOME_KEY, "closed"); } catch { /* closed for this visit only */ }
  };
  return { isOpen: () => open };
}
