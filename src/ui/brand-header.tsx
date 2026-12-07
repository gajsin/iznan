import type { ReactNode } from "react";
import { ThemeButton } from "./theme-button.js";
import { UiIcon } from "./ui-icon.js";

export function IznanMark() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="brand-mark"
      aria-hidden="true"
    >
      <use href="/icon.svg#iznan-mark" />
    </svg>
  );
}

function IznanLogo() {
  return (
    <span className="brand-wordmark" aria-hidden="true">
      <IznanMark />
      <span className="brand-wordmark-text">iznan</span>
    </span>
  );
}

export function BrandHeader({
  mode,
  centerSlot,
  actionsSlot,
}: {
  mode: "landing" | "workspace";
  centerSlot?: ReactNode;
  actionsSlot?: ReactNode;
}) {
  return (
    <header className={mode === "landing" ? "site-header site-header-landing" : "site-header"}>
      <a className="skip-link" href="#main-content">К содержимому</a>
      <div className="site-header-inner">
        <div className="header-left">
          <a href="/" className="brand-link" aria-label="IZNAN — на главную">
            <IznanLogo />
          </a>
        </div>
        {centerSlot && (
          <nav className="header-nav" aria-label="Разделы страницы">
            {centerSlot}
          </nav>
        )}
        <div className="header-actions">
          {actionsSlot}
          <ThemeButton />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="section-container site-footer-inner">
        <div className="site-footer-left">
          <a href="/" className="site-footer-mark" aria-label="IZNAN — на главную">
            <IznanMark />
          </a>
          <p className="site-footer-copy">
            Разработал{" "}
            <a href="https://gajsin.tech/" target="_blank" rel="noopener noreferrer">
              gajsin.tech
            </a>
          </p>
        </div>

        <nav className="site-footer-links" aria-label="Ссылки футера">
          <a href="/design-system" className="site-footer-link">Дизайн-система</a>
          <div className="site-footer-socials">
            <a
              href="https://github.com/gajsin/iznan"
              target="_blank"
              rel="noopener noreferrer"
              className="site-footer-link"
              aria-label="GitHub"
            >
              <UiIcon name="github" />
            </a>
            <a
              href="https://t.me/gajsinn"
              target="_blank"
              rel="noopener noreferrer"
              className="site-footer-link"
              aria-label="Telegram"
            >
              <UiIcon name="telegram" />
            </a>
          </div>
        </nav>
      </div>
    </footer>
  );
}
