/** Circular theme reveal powered by View Transitions API. */
export function revealTheme(anchor, update, isCurrent) {
  const root = document.documentElement;
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    delete root.dataset.themeReveal;
    update();
    return null;
  }
  const box = anchor.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.dataset.themeReveal = "true";
  const transition = document.startViewTransition(update);
  transition.ready
    .then(() => {
      if (!isCurrent()) return;
      const style = getComputedStyle(root);
      const duration = style.getPropertyValue("--motion-reveal").trim();
      const easing = style.getPropertyValue("--motion-ease").trim();
      if (!duration || !easing) throw Error("Missing theme motion tokens");
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: parseFloat(duration), easing, pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch((error) => {
      if (isCurrent() && error?.name !== "AbortError") console.warn("Theme reveal unavailable:", error);
    });
  const finish = () => {
    if (isCurrent()) delete root.dataset.themeReveal;
  };
  transition.finished.then(finish, finish);
  return transition;
}
