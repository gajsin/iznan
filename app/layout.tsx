import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./layers.css";
import "@xyflow/react/style.css";
import "../design-system/tokens.css";
import "../design-system/roles.css";
import "../design-system/controls.css";
import "./styles/landing.css";
import "./styles/workspace.css";
import "./styles/design-system.css";

export const metadata: Metadata = {
  title: "IZNAN. Карта зависимостей из ZIP",
  description: "IZNAN строит локальную карту зависимостей из ZIP. Каждая связь ведёт к строке исходного кода.",
};

const themeInitScript = `try{var t=localStorage.getItem("iznan-theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t;}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
