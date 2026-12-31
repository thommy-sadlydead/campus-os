import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Markdown the AI wrote: the assistant's answers, lecture notes and study
 * guides. Pictures show as their description and are never loaded. The AI
 * reads files and pages other people wrote, and a picture's address could
 * carry what it read to someone else's site as soon as the answer opens.
 */
export function AiMarkdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ img: ({ alt }) => <span>[Image{alt ? `: ${alt}` : ""}]</span> }}>
      {children}
    </ReactMarkdown>
  );
}
