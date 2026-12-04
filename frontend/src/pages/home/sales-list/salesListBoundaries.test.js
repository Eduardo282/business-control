// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dir = new URL("./", import.meta.url);
const pageUrl = new URL("../Sales.jsx", import.meta.url);

const files = readdirSync(dir)
  .filter((name) => /\.(js|jsx)$/.test(name) && !/\.test\./.test(name))
  .map((name) => ({ name, code: readFileSync(new URL(name, dir), "utf8") }));

const imports = (code) =>
  [...code.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);

const byKind = {
  pure: files.filter(({ name }) => /^salesList(Constants|Helpers)\.js$/.test(name)),
  presentation: files.filter(({ name }) => /^Sales(View|Toolbar|FilterBar|Table|Pagination)\.jsx$/.test(name)),
};

describe("sales-list module boundaries", () => {
  it("contains every expected layer", () => {
    expect(byKind.pure).toHaveLength(2);
    expect(byKind.presentation).toHaveLength(5);
  });

  it("keeps constants and helpers free of React, APIs and services", () => {
    for (const { name, code } of byKind.pure) {
      for (const specifier of imports(code)) {
        expect(specifier, `${name} -> ${specifier}`).not.toMatch(
          /^react|actionsAPI|\/services\/|\/hooks\/|\.jsx$|excelExport|pdfTableExport/,
        );
      }
    }
  });

  it("keeps presentation components free of data access and side effects", () => {
    for (const { name, code } of byKind.presentation) {
      for (const specifier of imports(code)) {
        expect(specifier, `${name} -> ${specifier}`).not.toMatch(
          /actionsAPI|\/services\/|\/hooks\/|excelExport|pdfTableExport|useSales/,
        );
      }
      expect(code, name).not.toMatch(/useEffect|useQuery|fetch\(/);
    }
  });

  it("keeps the route component a thin controller/view composition", () => {
    const code = readFileSync(pageUrl, "utf8");
    expect(code.split("\n").length).toBeLessThan(15);
    expect(imports(code).sort()).toEqual(["./sales-list/SalesView", "./sales-list/useSalesListController"]);
  });
});
