import { memo } from "react";
// Type-only, and erased at build time. The deep paths below are typed by
// ambient declarations inside this module's .d.ts, which only take effect once
// something pulls that file into the program.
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

// The default `Prism` build carries all ~300 refractor languages (268 KB
// gzipped, in the same chunk as react-markdown, on every chat page). These are
// the ones worth paying for; anything else falls through to unhighlighted code,
// which the refractor path already handles by catching and returning the raw
// value. Each module registers its own dependencies and aliases, so tsx brings
// jsx/typescript/javascript/markup and bash answers to sh and shell.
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
