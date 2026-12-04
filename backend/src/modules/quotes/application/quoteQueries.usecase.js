export function buildQuoteQueryUseCases({ quoteRepository }) {
  const {
    countPendingQuoteRequests,
    dismissAllQuoteNotifications,
    dismissQuoteNotification,
    findQuoteById,
    findQuoteItemsByQuoteId,
    findUnreadQuoteRequests,
    listAllNonRequestedQuotes,
    listPortalQuotesByContact,
    listQuotesByClientId,
    listQuotesByUserId,
    markQuoteNotificationAsRead,
  } = quoteRepository;

  const unwrapId = (idOrObj) =>
    typeof idOrObj === "object" && idOrObj !== null ? idOrObj.id : idOrObj;

  return {
    async getQuoteAction(id) {
      const targetId = typeof id === "object" ? id?.id : id;
      return findQuoteById(targetId);
    },
    async getQuoteItemsAction(quoteId) {
      const targetId = typeof quoteId === "object" ? quoteId?.quoteId || quoteId?.id : quoteId;
      return findQuoteItemsByQuoteId(targetId);
    },
    async listQuotesAction(filters) {
      return listAllNonRequestedQuotes(filters);
    },
    async listQuotesByClientAction(clientId) {
      return listQuotesByClientId(clientId);
    },
    async listQuotesByUserAction(userId) {
      return listQuotesByUserId(userId);
    },
    async listPortalQuotesAction(contactId) {
      return listPortalQuotesByContact(contactId);
    },
    async getPendingQuoteRequestsCountAction() {
      return countPendingQuoteRequests();
    },
    async getUnreadQuoteRequestsAction() {
      return findUnreadQuoteRequests();
    },
    async markQuoteNotificationReadAction(idOrObj) {
      const affected = await markQuoteNotificationAsRead(unwrapId(idOrObj));
      return affected > 0;
    },
    async dismissQuoteNotificationAction(idOrObj) {
      const affected = await dismissQuoteNotification(unwrapId(idOrObj));
      return affected > 0;
    },
    async dismissAllQuoteNotificationsAction() {
      const affected = await dismissAllQuoteNotifications();
      return affected > 0;
    },
  };
}
