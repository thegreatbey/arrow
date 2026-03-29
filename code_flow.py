"""Generate a PDF that links TypeScript default imports to their usages.

Install:
  pip install tree-sitter tree-sitter-language-pack pygments reportlab

Run:
  python code_flow.py path/to/file.ts

Limitations:
  - single-file, TypeScript/TSX parsing only
  - usage context is only the parent tree-sitter node type
  - connectors are drawn only when declaration+usage land on the same page
  - module resolution across files is not implemented yet
"""

import argparse
from collections import defaultdict
from pathlib import Path

from pygments import lex
from pygments.lexers import TypeScriptLexer
from pygments.styles import get_style_by_name
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.pdfgen import canvas
from tree_sitter import Query, QueryCursor
from tree_sitter_language_pack import get_language, get_parser

#language selection
LANGUAGE_FALLBACK_KEY = "typescript"
EXTENSION_LANGUAGE_MAP = {
    ".tsx": "typescript",  #tsx binding missing; reuse TS grammar
    ".jsx": "typescript",
    ".ts": "typescript",
    ".js": "javascript",
    ".py": "python",
    ".php": "php",
    ".go": "go",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
}


def select_language(file_path: Path):
    """Pick the correct tree-sitter language based on the extension."""
    suffix = file_path.suffix.lower()
    language_key = EXTENSION_LANGUAGE_MAP.get(suffix, LANGUAGE_FALLBACK_KEY)
    try:
        get_language(language_key)
    except LookupError as exc:
        if language_key == LANGUAGE_FALLBACK_KEY:
            raise SystemExit(
                f"Tree-sitter language '{language_key}' is unavailable."
            ) from exc
        print(
            f"warning: '{language_key}' unavailable, "
            f"falling back to '{LANGUAGE_FALLBACK_KEY}'."
        )
        language_key = LANGUAGE_FALLBACK_KEY
    return language_key

def gather_imports(language_obj, root, source_text):
    """Find default import names, their module, and declaration metadata."""
    query_text = """
(import_statement
  (import_clause
    (identifier) @bound_name
  )
  source: (string) @module
)
"""
    query = Query(language_obj, query_text)
    cursor = QueryCursor(query)
    imports = []
    for _, captures in cursor.matches(root):
        bound_nodes = captures.get("bound_name")
        module_nodes = captures.get("module")
        if not bound_nodes or not module_nodes:
            continue
        bound_node = bound_nodes[0]
        module_node = module_nodes[0]
        bound_name = source_text[
            bound_node.start_byte : bound_node.end_byte
        ].strip()
        module_name = source_text[
            module_node.start_byte : module_node.end_byte
        ].strip().strip('"\'')
        imports.append(
            {
                "name": bound_name,
                "module": module_name,
                "decl_line": bound_node.start_point[0] + 1,
                "decl_start": bound_node.start_byte,
                "decl_end": bound_node.end_byte,
                "usages": [],
            }
        )
    return imports


def has_ancestor(node, target_types):
    """Return True if the node has an ancestor whose type name matches."""
    current = node.parent
    while current:
        if current.type in target_types:
            return True
        current = current.parent
    return False


def gather_usages(root, source_text, imports):
    """Find identifier usages that match each default import."""
    name_map = {entry["name"]: entry for entry in imports}
    skip_types = {
        "import_statement",
        "import_clause",
        "variable_declarator",
        "function_declaration",
        "class_declaration",
        "parameter",
    }
    stack = [root]
    while stack:
        node = stack.pop()
        if node.type == "identifier":
            text = source_text[node.start_byte : node.end_byte]
            target = name_map.get(text)
            if target and not has_ancestor(node, skip_types):
                if (
                    node.start_byte == target["decl_start"]
                    and node.end_byte == target["decl_end"]
                ):
                    pass
                else:
                    usage = {
                        "line": node.start_point[0] + 1,
                        "context": node.parent.type if node.parent else "identifier",
                    }
                    target["usages"].append(usage)
        stack.extend(reversed(node.children))
    return imports


def build_summary(imports, source_lines):
    """Create the legend rows for the PDF header."""
    legend_lines = []
    if not imports:
        legend_lines.append("No default imports detected.")
        return legend_lines
    for entry in imports:
        legend_lines.append(
            f"{entry['name']} (imported from '{entry['module']}')"
        )
        total = len(entry["usages"])
        legend_lines.append(f"Used {total} time{'s' if total != 1 else ''}:")
        legend_lines.append(
            f"• Line {entry['decl_line']}: import declaration"
        )
        for usage in entry["usages"]:
            context = usage["context"]
            legend_lines.append(
                f"• Line {usage['line']}: {context}"
            )
        legend_lines.append("")
    return legend_lines


def highlight_lines(source_text):
    """Return the original lines plus per-line [(text, color)] segments."""
    style = get_style_by_name("monokai")
    lexer = TypeScriptLexer()
    lines = source_text.split("\n")
    segments = [[] for _ in lines]
    line_idx = 0
    for token, text in lex(source_text, lexer):
        color_info = style.style_for_token(token).get("color")
        token_color = f"#{color_info}" if color_info else "#DDDDDD"
        parts = text.split("\n")
        for i, part in enumerate(parts):
            if line_idx >= len(segments):
                segments.append([])
                lines.append("")
            if part:
                segments[line_idx].append((part, token_color))
            if i < len(parts) - 1:
                line_idx += 1
    if len(segments) < len(lines):
        while len(segments) < len(lines):
            segments.append([])
    return lines, segments


def layout_lines(lines, summary_height, page_height, top_margin, bottom_margin, line_height):
    """Map each line number to a page number and vertical position."""
    available_height_first = (
        page_height - top_margin - bottom_margin - summary_height
    )
    first_capacity = max(1, int(available_height_first // line_height))
    other_capacity = max(
        1,
        int((page_height - top_margin - bottom_margin) // line_height),
    )
    line_to_page = {}
    line_to_y = {}
    page = 1
    line_no = 1
    total_lines = len(lines)
    header_padding = 0.1 * inch
    while line_no <= total_lines:
        capacity = first_capacity if page == 1 else other_capacity
        page_top = (
            page_height - top_margin - summary_height - header_padding
            if page == 1
            else page_height - top_margin - header_padding
        )
        for idx in range(capacity):
            if line_no > total_lines:
                break
            y = page_top - idx * line_height
            line_to_page[line_no] = page
            line_to_y[line_no] = y
            line_no += 1
        page += 1
    total_pages = max(1, max(line_to_page.values()))
    return line_to_page, line_to_y, total_pages, first_capacity, other_capacity


def draw_pdf(
    output_path,
    legend_lines,
    lines,
    line_segments,
    imports,
    line_to_page,
    line_to_y,
    total_pages,
    page_size=letter,
):
    """Render the PDF with header, numbered code, and connectors."""
    c = canvas.Canvas(str(output_path), pagesize=page_size)
    page_width, page_height = page_size
    margin = 0.5 * inch
    line_number_width = 0.4 * inch
    code_x = margin + line_number_width + 0.15 * inch
    font_name = "Courier"
    font_size = 10
    line_height = font_size * 1.35
    header_line_height = 14
    summary_height = len(legend_lines) * header_line_height + 0.2 * inch
    connectors = defaultdict(list)
    color_cycle = [
        "#FF6F61",
        "#6B5B95",
        "#88B04B",
        "#F7CAC9",
        "#92A8D1",
        "#955251",
        "#B565A7",
    ]
    for idx, entry in enumerate(imports):
        entry["color"] = color_cycle[idx % len(color_cycle)]
        for usage in entry["usages"]:
            decl_page = line_to_page.get(entry["decl_line"])
            usage_page = line_to_page.get(usage["line"])
            if decl_page and decl_page == usage_page:
                connectors[decl_page].append(
                    {
                        "decl_line": entry["decl_line"],
                        "usage_line": usage["line"],
                        "color": entry["color"],
                    }
                )
    for current_page in range(1, total_pages + 1):
        if current_page == 1:
            y = page_height - margin
            c.setFont("Helvetica-Bold", 12)
            for line in legend_lines:
                c.drawString(margin, y, line)
                y -= header_line_height
            c.setFont(font_name, font_size)
            y -= 0.15 * inch
        lines_on_page = [
            ln for ln, pg in line_to_page.items() if pg == current_page
        ]
        for line_no in sorted(lines_on_page):
            y = line_to_y[line_no]
            c.setFillColor(colors.HexColor("#AAAAAA"))
            line_label = str(line_no).rjust(4)
            c.drawRightString(margin + line_number_width, y, line_label)
            x = code_x
            for segment in line_segments[line_no - 1]:
                text, color = segment
                c.setFillColor(colors.HexColor(color))
                c.setFont(font_name, font_size)
                c.drawString(x, y, text)
                x += c.stringWidth(text, font_name, font_size)
        for connection in connectors[current_page]:
            y1 = line_to_y[connection["decl_line"]] - line_height / 4
            y2 = line_to_y[connection["usage_line"]] - line_height / 4
            x = page_width - margin - 0.2 * inch
            c.setStrokeColor(colors.HexColor(connection["color"]))
            c.setLineWidth(1.5)
            c.line(x, y1, x, y2)
            arrow_size = 4
            c.setFillColor(colors.HexColor(connection["color"]))
            path = c.beginPath()
            path.moveTo(x, y2 - arrow_size)
            path.lineTo(x + arrow_size, y2)
            path.lineTo(x, y2 + arrow_size)
            path.close()
            c.drawPath(path, fill=1, stroke=0)
        if current_page < total_pages:
            c.showPage()
    c.save()


def main():
    parser = argparse.ArgumentParser(
        description="PDF that links default imports to usages."
    )
    parser.add_argument("file_path", help="Single TypeScript/TSX file to analyze.")
    args = parser.parse_args()
    file_path = Path(args.file_path)
    if not file_path.is_file():
        raise SystemExit(f"File not found: {file_path}")
    source_bytes = file_path.read_bytes()
    source_text = source_bytes.decode("utf-8", errors="replace")
    language_key = select_language(file_path)
    language_obj = get_language(language_key)
    parser_ts = get_parser(language_key)
    tree = parser_ts.parse(source_bytes)
    root = tree.root_node
    imports = gather_imports(language_obj, root, source_text)
    imports = gather_usages(root, source_text, imports)
    lines, segments = highlight_lines(source_text)
    legend_lines = build_summary(imports, lines)
    page_width, page_height = letter
    top_margin = 0.65 * inch
    bottom_margin = 0.65 * inch
    header_height = len(legend_lines) * 14 + 0.2 * inch
    line_height = 10 * 1.35
    (
        line_to_page,
        line_to_y,
        total_pages,
        _,
        _,
    ) = layout_lines(
        lines,
        header_height,
        page_height,
        top_margin,
        bottom_margin,
        line_height,
    )
    output_path = file_path.with_name(f"code-flow-{file_path.stem}.pdf")
    draw_pdf(
        output_path,
        legend_lines,
        lines,
        segments,
        imports,
        line_to_page,
        line_to_y,
        total_pages,
    )
    print(f"Wrote {output_path.absolute()}")


if __name__ == "__main__":
    main()
