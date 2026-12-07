import { BrandHeader } from "../src/ui/brand-header.js";
import { UiIcon } from "../src/ui/ui-icon.js";

export default function NotFound() {
  return (
    <>
      <BrandHeader mode="workspace" />
      <main id="main-content" className="workspace missing-page" tabIndex={-1}>
        <p className="mono muted">404</p>
        <h1>Страница не найдена</h1>
        <p className="muted">Проверь адрес или вернись на главную.</p>
        <a className="missing-page-link" href="/">На главную <UiIcon name="arrow" /></a>
      </main>
    </>
  );
}
