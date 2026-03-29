## Minimal invariant
- `code_flow.py` must parse a single TS/TSX file, locate each default import, and draw connectors between the declaration and same-page usages inside a generated PDF.
- The tool relies on tree-sitter language data shipped via `tree_sitter_language_pack` so that queries and highlighting stay in sync with the parsed AST.

## Why naive alternative fails
- Running without the tree-sitter query (or relying on `root.language`) crashes before any PDF can be produced, so evidence of default-import usage is never collected.
- Skipping the existing export path leaves the PDF generation (legend, layout, connectors) unexecuted, defeating the purpose of the script.

## Execution flow
1. CLI passes a path to `code_flow.py`; `select_language` chooses the grammar, and `Parser` parses the file.
2. `gather_imports` glues a `Query` to a `QueryCursor` to read default-import captures, then `gather_usages` walks the AST for the matching identifiers.
3. Highlighting, summary, layout, and `draw_pdf` render a numbered code listing with connectors, writing `code-flow-<stem>.pdf`.

## Minimal change
- The repo ships a single script; no additional source files are needed. Running `code_flow.py` now produces the PDF without the previously observed `AttributeError`.

## Safety check
- Tree-sitter still guards language availability via `select_language`. If a language is missing, the script fails fast with the existing message rather than continuing with invalid state.

## Display ideas
- Optional: add CLI flags for page-size or connector color if the feature grows later.
