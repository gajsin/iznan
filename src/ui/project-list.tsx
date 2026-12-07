"use client";

import { ArchiveUpload } from "./archive-upload.js";
import { BrandHeader, SiteFooter } from "./brand-header.js";
import { InteractivePreview } from "./interactive-preview.js";
import { MethodProof } from "./method-proof.js";
import { ZipPreparation } from "./zip-preparation.js";

export function ProjectList({ maxZipBytes }: { maxZipBytes: number }) {
  const navLinks = (
    <>
      <a href="#preview" className="header-nav-link">Карта</a>
      <a href="#capabilities" className="header-nav-link">Как устроен</a>
      <a href="#prepare-zip" className="header-nav-link">Подготовка ZIP</a>
    </>
  );

  return <ArchiveUpload maxZipBytes={maxZipBytes} mode="landing" renderLanding={(form, projectsAction) => (
    <div className="landing-page">
      <BrandHeader mode="landing" centerSlot={navLinks} actionsSlot={projectsAction} />

      <main id="main-content" className="landing-main">
        <section className="hero-band" aria-labelledby="home-title">
          <div className="section-container hero-intro">
            <h1 id="home-title" className="hero-title">
              Выверни проект наизнанку
            </h1>
            <p className="hero-subtitle">
              Статическая карта зависимостей из{"\u00A0"}ZIP. Выбери связь, чтобы увидеть её{"\u00A0"}строку в{"\u00A0"}коде.
            </p>

            {form}
          </div>

          <div className="section-container hero-demo">
            <InteractivePreview />
          </div>
        </section>

        <section id="capabilities" className="method-section" aria-labelledby="capabilities-heading">
          <div className="section-container">
            <div className="method-head">
              <h2 id="capabilities-heading" className="method-title">
                Как устроен локальный разбор
              </h2>
              <p className="method-summary">
                IZNAN разбирает исходники из{"\u00A0"}архива на{"\u00A0"}твоём устройстве. Собирать проект, устанавливать зависимости или писать README не{"\u00A0"}нужно.
              </p>
            </div>

            <MethodProof />
          </div>
        </section>

        <section id="prepare-zip" className="method-section" aria-labelledby="prepare-zip-heading">
          <div className="section-container">
            <div className="method-head">
              <h2 id="prepare-zip-heading" className="method-title">Подготовка ZIP</h2>
              <p className="method-summary">
                Сохрани структуру папок и{"\u00A0"}файлы настроек. Так IZNAN найдёт исходники по{"\u00A0"}тем{"\u00A0"}же путям, что и{"\u00A0"}в{"\u00A0"}проекте.
              </p>
            </div>
            <ZipPreparation maxZipBytes={maxZipBytes} />
          </div>
        </section>
      </main>

      <SiteFooter />

    </div>
  )} />;
}
