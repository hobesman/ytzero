import DOMPurify from "dompurify";
import { marked } from "marked";
import { useMemo } from "react";

// Model output is untrusted: markdown is rendered to HTML and then sanitized,
// and every link opens in a new tab without access to this page.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer nofollow");
  }
});

export function renderChatMarkdown(source: string): string {
  const html = marked.parse(source, { async: false, gfm: true, breaks: true }) as string;
  return DOMPurify.sanitize(html, { FORBID_TAGS: ["img", "style", "form", "input", "button"], FORBID_ATTR: ["style"] });
}

export function ChatMarkdown({ source, className }: { source: string; className?: string }) {
  const html = useMemo(() => renderChatMarkdown(source), [source]);
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
