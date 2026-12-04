// Supports the plain SQL migrations in this repository, not DELIMITER scripts.
export function splitSqlStatements(sql) {
  const statements = [];
  let current = "";
  let quote = null;
  let comment = null;
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    const next = sql[i + 1];
    if (comment === "line") {
      if (char === "\n") { comment = null; current += "\n"; }
      continue;
    }
    if (comment === "block") {
      if (char === "*" && next === "/") { comment = null; current += " "; i += 1; }
      continue;
    }
    if (quote) {
      current += char;
      if (char === "\\" && quote !== "`" && next !== undefined) {
        current += next;
        i += 1;
      } else if (char === quote) {
        if (next === quote) { current += next; i += 1; }
        else quote = null;
      }
      continue;
    }
    if (char === "#" || (char === "-" && next === "-" && /\s/.test(sql[i + 2] || "\n"))) {
      comment = "line";
    } else if (char === "/" && next === "*") {
      comment = "block";
      i += 1;
    } else if (["'", '"', "`"].includes(char)) {
      quote = char;
      current += char;
    } else if (char === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (quote || comment === "block") throw new Error("Unterminated SQL string or comment");
  if (current.trim()) statements.push(current.trim());
  return statements;
}
