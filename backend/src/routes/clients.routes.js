import { Router } from "express";
import {
  importClientsFromDriveAction,
  importClientsFromLocalAction,
  listClientsDynamicAction,
  updateClientDynamicAction,
} from "../services/clientsDynamic.service.js";
import { requireBackofficeRole } from "../middlewares/requireBackofficeRole.middleware.js";

const router = Router();

router.get("/dynamic", requireBackofficeRole, async (req, res) => {
  try {
    const { limit, offset } = req.query;
    const data = await listClientsDynamicAction({ limit, offset });
    return res.json(data);
  } catch (error) {
    return res.status(500).json({
      message:
        error.message || "No se pudo obtener la tabla dinámica de clientes.",
    });
  }
});

router.put("/:id/dynamic", requireBackofficeRole, async (req, res) => {
  try {
    const payload =
      req.body && typeof req.body === "object" && !Array.isArray(req.body) ?
        req.body
      : {};

    const client = await updateClientDynamicAction({
      id: req.params.id,
      input: payload,
    });

    return res.json(client);
  } catch (error) {
    return res.status(400).json({
      message: error.message || "No se pudo actualizar el cliente.",
    });
  }
});

router.post("/import-drive", requireBackofficeRole, async (req, res) => {
  try {
    const { fileUrl } = req.body || {};
    const report = await importClientsFromDriveAction({
      fileUrl,
      createdByUserId: req.user.userId,
    });

    return res.json(report);
  } catch (error) {
    return res.status(400).json({
      message: error.message || "No se pudo importar el archivo desde Drive.",
    });
  }
});

router.post("/import-local-base64", requireBackofficeRole, async (req, res) => {
  try {
    const { fileBase64 } = req.body || {};
    const report = await importClientsFromLocalAction({
      fileBase64,
      createdByUserId: req.user.userId,
    });

    return res.json(report);
  } catch (error) {
    return res.status(400).json({
      message: error.message || "No se pudo importar el archivo local.",
    });
  }
});

export default router;
