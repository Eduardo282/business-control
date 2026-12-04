export const EXCEL_VIEW_STORAGE_KEY = "clients_excel_view_config";

export const DEFAULT_VISIBLE_CLIENT_COLUMNS = [
  "business_name",
  "rfc",
  "email1",
  "celular",
];

export const STANDARD_CLIENT_DETAIL_COLUMNS = [
  "ciudad",
  "telefono",
  "email2",
  "codigo_postal",
];

export const SYSTEM_CLIENT_COLUMNS = [
  "id",
  "created_at",
  "updated_at",
  "created_by_user_id",
  "portal_password_hash",
  "has_client_portal_access",
  "has_portal_access",
  "is_active",
  "is_deleted",
  "deleted_at",
  "nombre_completo",
  "full_name",
  "correo_electronico",
  "puesto",
  "position_title",
];

export const DEFAULT_CLIENT_COLUMN_LABELS = {
  business_name: "Razón Social",
  rfc: "RFC",
  email1: "Correo Principal",
  email2: "Correo Secundario",
  celular: "Celular",
  telefono: "Teléfono",
  codigo_postal: "Código Postal",
  ciudad: "Ciudad",
};

export const FIXED_MAIN_COLUMNS_COUNT = 4;

export const QUICK_FILTER_FIELDS = [
  {
    id: "business_name",
    aliases: ["business_name", "razon_social"],
    buttonLabel: "razon social",
  },
  {
    id: "codigo_postal",
    aliases: ["codigo_postal", "cp", "postal_code"],
    buttonLabel: "codigo postal",
  },
  {
    id: "ciudad",
    aliases: ["ciudad", "city"],
    buttonLabel: "ciudad",
  },
];

export const CLIENT_TEMPLATE_COLUMNS = [
  "RAZÓN SOCIAL",
  "RFC",
  "CORREO PRINCIPAL",
  "CELULAR",
  "CIUDAD",
  "TELÉFONO",
  "CORREO SECUNDARIO",
  "CÓDIGO POSTAL",
];

export const CLIENT_PAGE_SIZES = [10, 25, 50, 100];
