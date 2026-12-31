globalThis.CapillaryAvatar = function CapillaryAvatar(host, options) {
  "use strict";
  options ??= {};
  const doc = host.ownerDocument;
  const element = doc.createElement("span");
  element.className = "cui-avatar";
  element.setAttribute("role", "img");
  const letters = doc.createElement("span");
  const presence = doc.createElement("span");
  presence.className = "cui-avatar-presence";
  element.append(letters, presence);
  let image;

  const segmenter = Intl.Segmenter && new Intl.Segmenter();
  function initial(word) {
    return segmenter ? segmenter.segment(word).containing(0).segment : Array.from(word)[0];
  }

  function clearImage() {
    if (!image) return;
    image.onload = image.onerror = null;
    letters.hidden = false;
    image.remove();
    image.removeAttribute("src");
    image = undefined;
  }

  function set({ name, initials, src, status, size = "medium" }) {
    if (!["small", "medium", "large"].includes(size)) throw new RangeError("Unknown avatar size.");
    if (status !== undefined && !["online", "away", "busy", "offline"].includes(status)) {
      throw new RangeError("Unknown avatar status.");
    }
    const label = name?.trim() || initials?.trim() || "Guest";
    const words = label.split(/\s+/);
    letters.textContent = initials?.trim() || (initial(words[0]) + (words.length > 1 ? initial(words.at(-1)) : "")).toUpperCase();
    element.dataset.size = size;
    presence.hidden = !status;
    presence.dataset.status = status ?? "";
    element.title = status ? label + " — " + status : label;
    element.setAttribute("aria-label", element.title);

    clearImage();
    if (src) {
      image = doc.createElement("img");
      image.alt = "";
      image.hidden = true;
      image.onload = () => { letters.hidden = true; image.hidden = false; };
      image.onerror = clearImage;
      element.insertBefore(image, presence);
      image.src = src;
    }
  }

  set(options);
  host.replaceChildren(element);
  return { element, set, destroy() { clearImage(); element.remove(); } };
};
