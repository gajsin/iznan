"use client";

import { createElement, useEffect, useState, type ComponentProps } from "react";

export function ChoiceField({ children, ...props }: ComponentProps<"select">) {
  const [customTrigger, setCustomTrigger] = useState(false);

  useEffect(() => {
    setCustomTrigger(CSS.supports("appearance", "base-select") && "HTMLSelectedContentElement" in window);
  }, []);

  return (
    <select {...props}>
      {customTrigger && <button type="button">{createElement("selectedcontent")}</button>}
      {children}
    </select>
  );
}
