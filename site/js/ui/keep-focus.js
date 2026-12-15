// A list drawn again keeps the keyboard focus: the control with the same data-id in the new rows takes it.

/** Replaces the children of `list`; a focused control in it moves the focus to its new twin (same `data-id`). */
export function replaceKeepingFocus(list, children) {
  const focused = document.activeElement;
  const id = focused && list.contains(focused) ? focused.dataset?.id : undefined;
  list.replaceChildren(...children);
  if (id === undefined) return;
  [...list.querySelectorAll("[data-id]")].find((el) => el.dataset.id === id)?.focus();
}
