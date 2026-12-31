import { useState, type ReactNode } from "react";
export function ReceiptGroup({
  heading,
  children,
}: {
  heading: ReactNode;
  children: () => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <article className="receipt">
      <details onToggle={(e) => setExpanded(e.currentTarget.open)}>
        <summary>{heading}</summary>
        {expanded && children()}
      </details>
    </article>
  );
}
