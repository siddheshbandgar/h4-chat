import { memo } from "react";
// Type-only, but load-bearing: it pulls in the .d.ts whose ambient
// declarations type the deep paths below.
import type { SyntaxHighlighterProps } from "react-syntax-highlighter";
import SyntaxHighlighter from "react-syntax-highlighter/dist/esm/prism-light";
import { a11yDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import bash from "react-syntax-highlighter/dist/esm/languages/prism/bash";
import css from "react-syntax-highlighter/dist/esm/languages/prism/css";
import diff from "react-syntax-highlighter/dist/esm/languages/prism/diff";
import go from "react-syntax-highlighter/dist/esm/languages/prism/go";
import java from "react-syntax-highlighter/dist/esm/languages/prism/java";
import json from "react-syntax-highlighter/dist/esm/languages/prism/json";
import markdown from "react-syntax-highlighter/dist/esm/languages/prism/markdown";
import php from "react-syntax-highlighter/dist/esm/languages/prism/php";
import python from "react-syntax-highlighter/dist/esm/languages/prism/python";
import ruby from "react-syntax-highlighter/dist/esm/languages/prism/ruby";
import rust from "react-syntax-highlighter/dist/esm/languages/prism/rust";
import sql from "react-syntax-highlighter/dist/esm/languages/prism/sql";
import tsx from "react-syntax-highlighter/dist/esm/languages/prism/tsx";
import yaml from "react-syntax-highlighter/dist/esm/languages/prism/yaml";

// The default `Prism` build bundles all ~300 languages. Each module below
// registers its own dependencies and aliases; anything unregistered renders
// unhighlighted.
const languages = {
  bash,
  css,
  diff,
  go,
  java,
  json,
  markdown,
  php,
  python,
  ruby,
  rust,
  sql,
  tsx,
  yaml,
};

for (const [name, language] of Object.entries(languages)) {
  SyntaxHighlighter.registerLanguage(name, language);
}

interface CodeBlockProps {
  value: string;
  language?: SyntaxHighlighterProps["language"];
}

const CodeBlock: React.FC<CodeBlockProps> = memo(
  ({ language = "js", value }) => {
    return (
      <div className="max-w-full overflow-x-auto [&_pre]:my-0 [&_pre]:max-w-none">
        <SyntaxHighlighter language={language} style={a11yDark}>
          {value}
        </SyntaxHighlighter>
      </div>
    );
  }
);

CodeBlock.displayName = "CodeBlock";

export default CodeBlock;
