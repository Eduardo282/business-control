export function registerTypingHandlers(io, socket, context) {
  const { user, isAgent, authorizeConversation } = context;
  for (const event of ["typing:start", "typing:stop"]) {
    socket.on(event, async (payload = {}) => {
      try {
        const { conversationId } = payload;
        const conversation = await authorizeConversation(conversationId);
        if (conversation.status === "CLOSED") return;
        socket.to(`conv:${conversationId}`).emit(event, {
          conversationId,
          user: { id: user.userId || user.contactId, isAgent },
        });
      } catch {
        socket.emit("error", { message: "Conversacion no disponible" });
      }
    });
  }
}
