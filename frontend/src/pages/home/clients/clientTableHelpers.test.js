import { describe, expect, it } from "vitest";

import {
  buildExportColumns,
  filterClients,
  getDetailColumns,
  getFilterableColumns,
  getFixedMainColumnNames,
  getFilterPickerOptions,
  getPrimaryTableColumns,
  getTableColumnsFromView,
  groupDetailColumnsByPrimary,
  sortClientRowsForExcelView,
} from "./clientTableHelpers";

describe("clientTableHelpers", () => {
  it("excludes system and contact-only columns from filterable client columns", () => {
    expect(
      getFilterableColumns([
        { name: "id" },
        { name: "business_name" },
        { name: "rfc" },
        { name: "has_client_portal_access" },
        { name: "has_portal_access" },
        { name: "is_active" },
        { name: "is_deleted" },
        { name: "nombre_completo" },
        { name: "correo_electronico" },
        { name: "puesto" },
        { name: "created_at" },
        { name: "updated_at" },
        { name: "created_by_user_id" },
        { name: "portal_password_hash" },
      ]).map((column) => column.name),
    ).toEqual(["business_name", "rfc"]);
  });

  it("always uses the core client fields as the fixed table columns", () => {
    expect(getFixedMainColumnNames()).toEqual([
      "business_name",
      "rfc",
      "email1",
      "celular",
    ]);
  });

  it("keeps core fields in the main row and preserves standard client details when Excel order starts with other headers", () => {
    const filterableColumns = getFilterableColumns(
      [
        "business_name",
        "rfc",
        "email1",
        "email2",
        "celular",
        "telefono",
        "codigo_postal",
        "ciudad",
        "nombre_completo",
        "correo_electronico",
        "puesto",
        "giro_comercial",
      ].map((name) => ({ name, label: name })),
    );
    const excelViewColumns = [
      "business_name",
      "nombre_completo",
      "correo_electronico",
      "puesto",
      "giro_comercial",
    ];
    const fixedMainColumnNames = getFixedMainColumnNames();
    const tableColumns = getTableColumnsFromView({
      filterableColumns,
      excelViewColumns,
      columnLabelOverrides: {},
      fixedMainColumnNames,
    });
    const primaryColumns = getPrimaryTableColumns(
      tableColumns,
      fixedMainColumnNames,
    );

    expect(primaryColumns.map((column) => column.name)).toEqual([
      "business_name",
      "rfc",
      "email1",
      "celular",
    ]);
    expect(primaryColumns.map((column) => column.label)).toEqual([
      "Razón Social",
      "RFC",
      "Correo Principal",
      "Celular",
    ]);
    expect(
      getDetailColumns(tableColumns, primaryColumns).map(
        (column) => column.name,
      ),
    ).toEqual([
      "ciudad",
      "telefono",
      "email2",
      "codigo_postal",
      "giro_comercial",
    ]);
  });

  it("fills missing fixed columns from the configured table order", () => {
    const columns = [
      { name: "business_name" },
      { name: "rfc" },
      { name: "email1" },
      { name: "celular" },
      { name: "ciudad" },
    ];

    expect(
      getPrimaryTableColumns(columns, ["rfc", "missing"]),
    ).toEqual([
      { name: "rfc" },
      { name: "business_name" },
      { name: "email1" },
      { name: "celular" },
    ]);
  });

  it("deduplicates and sorts filter values without accents or case", () => {
    expect(
      getFilterPickerOptions(
        [
          { city: " Mérida " },
          { city: "merida" },
          { city: "Álvaro Obregón" },
          { city: "" },
        ],
        "city",
      ),
    ).toEqual(["Álvaro Obregón", "Mérida"]);
  });

  it("combines accent-insensitive search with exact field filters", () => {
    const clients = [
      { business_name: "Árbol SA", city: "Mérida" },
      { business_name: "Arboleda", city: "Monterrey" },
    ];

    expect(
      filterClients({
        allClients: clients,
        query: "arbol",
        filters: { city: "merida" },
        searchableColumns: [{ name: "business_name" }, { name: "city" }],
      }),
    ).toEqual([clients[0]]);
  });

  it("prioritizes imported rows and then the newest numeric id", () => {
    const clients = [
      { id: 1, email1: "" },
      { id: 2, email1: "two@example.com" },
      { id: 3, email1: "three@example.com" },
    ];

    expect(sortClientRowsForExcelView(clients, ["email1"])).toEqual([
      clients[2],
      clients[1],
      clients[0],
    ]);
  });

  it("balances unrelated detail columns across primary columns", () => {
    const primary = [{ name: "business_name" }, { name: "rfc" }];
    const details = [{ name: "city" }, { name: "phone" }];

    expect(groupDetailColumnsByPrimary(details, primary)).toEqual({
      business_name: [details[0]],
      rfc: [details[1]],
    });
  });

  it("makes duplicate export labels unique using the field name", () => {
    expect(
      buildExportColumns([
        { name: "email1", label: "Correo" },
        { name: "email2", label: "Correo" },
      ]),
    ).toEqual([
      { name: "email1", label: "Correo" },
      { name: "email2", label: "Correo (email2)" },
    ]);
  });
});
