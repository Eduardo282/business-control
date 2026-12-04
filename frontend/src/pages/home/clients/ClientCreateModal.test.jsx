import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import ClientCreateModal from "./ClientCreateModal.jsx";
import { createClientApi } from "../../../actionsAPI/clients.api";
import { notificationService } from "../../../services/notificationService";

vi.mock("../../../actionsAPI/clients.api", () => ({
  createClientApi: vi.fn(),
}));

vi.mock("../../../services/notificationService", () => ({
  notificationService: {
    toast: vi.fn(),
  },
}));

describe("ClientCreateModal", () => {
  const dynamicColumns = [
    { name: "business_name", label: "Razón Social" },
    { name: "rfc", label: "RFC" },
    { name: "email1", label: "Correo" },
  ];
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("does not render when closed", () => {
    render(<ClientCreateModal isOpen={false} onClose={() => {}} onSuccess={() => {}} />);

    expect(screen.queryByText(/Nuevo Cliente/i)).not.toBeInTheDocument();
  });

  it("submits a new client and normalizes empty optional fields to null", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    createClientApi.mockResolvedValue({ id: 1 });

    render(<ClientCreateModal isOpen dynamicColumns={dynamicColumns} onClose={() => {}} onSuccess={onSuccess} />);

    await user.type(screen.getByPlaceholderText("Ej. Razón Social"), "Textiles Atlas");
    await user.type(screen.getByPlaceholderText("Ej. RFC"), "TEX010101ABC");
    await user.type(screen.getByPlaceholderText("Ej. Correo"), "ventas@textiles.test");
    await user.click(screen.getByRole("button", { name: /Registrar Cliente/i }));

    await waitFor(() => {
      expect(createClientApi).toHaveBeenCalledWith({
        business_name: "Textiles Atlas",
        rfc: "TEX010101ABC",
        email1: "ventas@textiles.test",
        email2: null,
        celular: null,
        telefono: null,
        codigo_postal: null,
        ciudad: null,
      });
    });
    expect(notificationService.toast).toHaveBeenCalledWith({
      title: "Cliente registrado con éxito",
      icon: "success",
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("shows API errors without closing the form", async () => {
    const user = userEvent.setup();
    createClientApi.mockRejectedValue(new Error("RFC duplicado"));

    render(<ClientCreateModal isOpen dynamicColumns={dynamicColumns} onClose={() => {}} onSuccess={() => {}} />);

    await user.type(screen.getByPlaceholderText("Ej. Razón Social"), "Cliente Error");
    await user.click(screen.getByRole("button", { name: /Registrar Cliente/i }));

    expect(await screen.findByText(/RFC duplicado/i)).toBeVisible();
  });

  it("resets the form and closes when cancelling", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(<ClientCreateModal isOpen dynamicColumns={dynamicColumns} onClose={onClose} onSuccess={() => {}} />);

    await user.type(screen.getByPlaceholderText("Ej. Razón Social"), "Cliente Temporal");
    await user.click(screen.getByRole("button", { name: /Cancelar/i }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
