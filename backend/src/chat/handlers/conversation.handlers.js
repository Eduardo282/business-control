import * as chatService from "../chat.service.js";
import { logger } from "../../utils/logger.js";
import { resolveStartContactId } from "../chat.access.js";

export function registerConversationHandlers(io, socket, context, service = chatService) {
  const { user, isAgent, joinConvRoom, conversationPresence, authorizeConversation } = context;

  // ── Client starts a new conversation ──
  socket.on("conversation:start", async (payload = {}) => {
    try {
      const { subject, contactId } = payload;
      const cId = resolveStartContactId(user, contactId);
      if (!cId) {
        return socket.emit("error", { message: "Se requiere contactId" });
      }

      // Check if there's already an open conversation
      const existing = await service.getOpenConversationByContact(cId);
      if (existing) {
        joinConvRoom(existing.id);
        const messages = await service.getMessages(existing.id);
        return socket.emit("conversation:created", { conversation: existing, messages, resumed: true });
      }

      const conversation = await service.createConversation(cId, subject || "Soporte General");

      // Add system message
      await service.addMessage(conversation.id, "SYSTEM", null, "Bienvenido al chat de soporte. Un agente se conectará pronto.");

      joinConvRoom(conversation.id);

      const messages = await service.getMessages(conversation.id);
      socket.emit("conversation:created", { conversation, messages, resumed: false });

      // Notify agents about new waiting conversation
      const waiting = await service.getWaitingConversations();
      io.to("agents").emit("queue:update", waiting);
    } catch (err) {
      logger.error("conversation:start error:", err);
      socket.emit("error", { message: "Error al iniciar conversación" });
    }
  });

  // ── Join an existing conversation ──
  socket.on("conversation:join", async (payload = {}) => {
    try {
      const { conversationId } = payload;
      const conversation = await authorizeConversation(conversationId);
      if (!conversation) {
        return socket.emit("error", { message: "Conversación no encontrada" });
      }

      joinConvRoom(conversationId);
      const messages = await service.getMessages(conversationId);
      socket.emit("conversation:created", { conversation, messages, resumed: true });

      // Notify the other party that we reconnected
      socket.to(`conv:${conversationId}`).emit("user:reconnected", {
        conversationId,
        isAgent,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      logger.error("conversation:join error:", err);
      socket.emit("error", { message: "Error al unirse a conversación" });
    }
  });

  // ── Close conversation ──
  socket.on("conversation:close", async (payload = {}) => {
    try {
      const { conversationId } = payload;
      const existing = await authorizeConversation(conversationId);
      if (!existing) {
        return socket.emit("error", { message: "Conversación no encontrada" });
      }
      if (existing.status === "CLOSED") {
        return socket.emit("conversation:closed", {
          conversation: existing,
          closedBy: "el sistema",
        });
      }

      const closedBy = isAgent ? "el agente" : "el cliente";
      const conversation = await service.closeConversation(conversationId);

      const sysMsg = await service.addMessage(
        conversationId,
        "SYSTEM",
        null,
        `La conversación ha sido suspendida por ${closedBy}. El historial se conservará.`
      );

      io.to(`conv:${conversationId}`).emit("message:new", sysMsg);
      io.to(`conv:${conversationId}`).emit("conversation:closed", { conversation, closedBy });

      // Update waiting queue
      const waiting = await service.getWaitingConversations();
      io.to("agents").emit("queue:update", waiting);

      // Clean up presence
      conversationPresence.delete(Number(conversationId));
    } catch (err) {
      logger.error("conversation:close error:", err);
      socket.emit("error", { message: "Error al cerrar conversación" });
    }
  });

  // ── Rate conversation ──
  socket.on("conversation:rate", async (payload = {}) => {
    try {
      const { conversationId, rating } = payload;
      const conversation = await authorizeConversation(conversationId);
      if (isAgent || conversation.status !== "CLOSED") return;
      const numericRating = Number(rating);
      if (!Number.isFinite(numericRating) || !Number.isInteger(numericRating)) return;
      if (numericRating < 1 || numericRating > 5) return;
      await service.rateConversation(conversationId, numericRating);
      socket.emit("conversation:rated", { conversationId, rating: numericRating });
    } catch (err) {
      logger.error("conversation:rate error:", err);
    }
  });
}
