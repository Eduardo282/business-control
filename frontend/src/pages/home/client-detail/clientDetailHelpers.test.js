import { describe, expect, it } from "vitest";
import {
  filterContacts,
  getClientGeneralColumns,
  getClientGeneralFields,
  getContactColumnsFromView,
  getContactEditableColumns,
  getContactFilterOptions,
  getContactPrimaryColumns,
  getOrphanClientGeneralFieldName,
  isClientFieldFullWidth,
  resolveDetailHostColumn,
} from "./clientDetailHelpers";

describe("client detail layout helpers", () => {
  it("hides stray contact/system columns from client general details and omits empty custom fields", () => {
    const dynamicColumns = [
      { name: "business_name", label: "RAZÓN SOCIAL" },
      { name: "nombre_completo", label: "NOMBRE COMPLETO" },
      { name: "correo_electronico", label: "CORREO ELECTRÓNICO" },
      { name: "puesto", label: "PUESTO" },
      { name: "has_client_portal_access", label: "HAS CLIENT PORTAL ACCESS" },
      { name: "is_active", label: "IS ACTIVE" },
      { name: "rfc", label: "RFC" },
      { name: "email1", label: "CORREO PRINCIPAL" },
      { name: "celular", label: "CELULAR" },
      { name: "giro_comercial", label: "Giro Comercial" },
      { name: "sector", label: "Sector" },
    ];

    const generalColumns = getClientGeneralColumns(dynamicColumns, [
      "business_name",
      "nombre_completo",
      "correo_electronico",
      "puesto",
    ]);

    expect(generalColumns.map((col) => col.name)).toEqual([
      "business_name",
      "rfc",
      "email1",
      "celular",
      "giro_comercial",
      "sector",
    ]);

    const fields = getClientGeneralFields(
      {
        business_name: "Administradora JMJ7",
        rfc: "LACT010712XM0",
        email1: "contacto@lacteos.test",
        celular: "",
        giro_comercial: "Alimentos",
        sector: "",
      },
      generalColumns,
      {},
    );

    expect(fields).toEqual([
      { name: "business_name", label: "RAZÓN SOCIAL", value: "Administradora JMJ7" },
      { name: "rfc", label: "RFC", value: "LACT010712XM0" },
      { name: "email1", label: "CORREO PRINCIPAL", value: "contacto@lacteos.test" },
      { name: "celular", label: "CELULAR", value: "—" },
      { name: "giro_comercial", label: "Giro Comercial", value: "Alimentos" },
    ]);
  });

  it("keeps address-like fields and the orphan compact field full width", () => {
    expect(isClientFieldFullWidth("shipping_address")).toBe(true);
    expect(
      getOrphanClientGeneralFieldName([
        { name: "business_name" },
        { name: "rfc" },
        { name: "email1" },
        { name: "telefono" },
      ]),
    ).toBe("telefono");
  });

  it("aligns detail columns by affinity and then by current load", () => {
    const primaryColumns = [
      { name: "full_name", label: "Nombre completo" },
      { name: "email", label: "Correo electrónico" },
    ];

    expect(
      resolveDetailHostColumn(
        { name: "secondary_email", label: "Correo secundario" },
        primaryColumns,
        { full_name: [], email: [] },
      ),
    ).toBe("email");
    expect(
      resolveDetailHostColumn(
        { name: "phone", label: "Teléfono" },
        primaryColumns,
        { full_name: [{ name: "department" }], email: [] },
      ),
    ).toBe("email");
  });
});

describe("client detail contact helpers", () => {
  const dynamicColumns = [
    { name: "id", label: "ID" },
    { name: "phone", label: "Phone" },
    { name: "email", label: "Email importado" },
    { name: "full_name", label: "Name" },
    { name: "department", label: "Departamento" },
  ];

  it("orders Excel columns first, appends remaining DB columns, and applies labels", () => {
    const columns = getContactColumnsFromView(
      dynamicColumns,
      ["full_name", "email"],
      { department: "Área" },
    );

    // Excel columns come first; remaining DB columns are appended for detail panel
    expect(columns.map((column) => column.name)).toEqual([
      "full_name",
      "email",
      "phone",
      "department",
    ]);
    expect(columns.map((column) => column.label)).toEqual([
      "Nombre completo",
      "Correo electrónico",
      "Teléfono",
      "Área",
    ]);
    // Primary columns restricted to Excel pool: [full_name, email]
    expect(
      getContactPrimaryColumns(columns, ["full_name", "email"]).map((c) => c.name),
    ).toEqual(["full_name", "email"]);
  });

  it("uses the Excel-driven column order for primary columns when email is not present", () => {
    // Simulates an Excel that has full_name and phone but no email column
    const columnsNoEmail = getContactColumnsFromView(
      [
        { name: "full_name", label: "Nombre" },
        { name: "phone", label: "Teléfono" },
        { name: "department", label: "Dept" },
      ],
      ["full_name", "phone"],
      {},
    );

    // Primary columns follow the Excel order — email is NOT in the pool
    expect(
      getContactPrimaryColumns(columnsNoEmail, ["full_name", "phone"]).map((c) => c.name),
    ).toEqual(["full_name", "phone"]);

    // Edit form is restricted to Excel columns only — no email field
    expect(
      getContactEditableColumns(columnsNoEmail, ["full_name", "phone"]).map((c) => c.name),
    ).toEqual(["full_name", "phone"]);
  });

  it("never promotes a DB-only column to primary when Excel view is active", () => {
    // DB has full_name and email; Excel only exported full_name (single column)
    const cols = getContactColumnsFromView(
      [{ name: "full_name", label: "Nombre" }, { name: "email", label: "Email" }],
      ["full_name"],
      {},
    );
    // email appears in contactColumnsFromView as a remaining DB column
    expect(cols.map((c) => c.name)).toContain("email");
    // but it must NOT become a primary column because it's not in the Excel view
    expect(
      getContactPrimaryColumns(cols, ["full_name"]).map((c) => c.name),
    ).toEqual(["full_name"]);
  });

  it("filters only active contacts across search and exact normalized filters", () => {
    const rows = [
      {
        id: 1,
        full_name: "José Pérez",
        email: "jose@example.com",
        position_title: "Dirección",
        is_active: true,
      },
      {
        id: 2,
        full_name: "Ana",
        email: "ana@example.com",
        position_title: "Ventas",
        is_active: false,
      },
      {
        id: 3,
        full_name: "Luis",
        email: "luis@example.com",
        position_title: "Ventas",
        is_active: true,
      },
    ];

    expect(
      filterContacts(
        rows,
        "jose",
        { position_title: "direccion" },
        dynamicColumns,
      ).map((contact) => contact.id),
    ).toEqual([1]);
    expect(
      filterContacts(rows, "", { position_title: "" }, dynamicColumns).map(
        (contact) => contact.id,
      ),
    ).toEqual([1, 3]);
  });

  it("deduplicates active filter options using normalized values", () => {
    expect(
      getContactFilterOptions(
        [
          { position_title: "Dirección", is_active: true },
          { position_title: "direccion", is_active: true },
          { position_title: "Ventas", is_active: false },
        ],
        "position_title",
      ),
    ).toEqual(["Dirección"]);
  });
});
