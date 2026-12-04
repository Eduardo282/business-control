import { loginAction } from "../../../modules/users/userActions.js";
import { registerUserAction } from "../../../modules/users/userActions.js";
import { loginContactAction } from "../../../modules/contacts/contactActions.js";
import { changePortalPasswordAction, requestPortalPasswordResetAction, resetPortalPasswordAction } from "../../../modules/users/portalPasswordActions.js";
import { createMasterGrantAction, verifyMasterPasswordAction } from "../../../modules/users/authorization.js";
import { authAttemptLimiter } from "../../../security/authAttemptLimiter.js";

async function consumeAttempt(fieldName, args, ctx) {
  await (ctx?.authAttemptLimiter || authAttemptLimiter).consume({ fieldName, args, clientIp: ctx?.clientIp });
}

export const login = async (_parent, { input }, ctx) => {
  await consumeAttempt("login", { input }, ctx);
  return loginAction(input, ctx);
};

export const loginContact = async (_parent, { email, password }, ctx) => {
  await consumeAttempt("loginContact", { email }, ctx);
  return loginContactAction({ email, password }, ctx);
};

export const registerUser = async (_parent, { input, masterGrant }, ctx) => {
  await consumeAttempt("registerUser", { input }, ctx);
  return registerUserAction(input, { user: ctx?.user, masterGrant });
};

export const verifyMasterPassword = async (_parent, { password }, ctx) => {
  await consumeAttempt("verifyMasterPassword", {}, ctx);
  return verifyMasterPasswordAction({ password });
};

export const createMasterGrant = async (_parent, input, ctx) => {
  await consumeAttempt("createMasterGrant", {}, ctx);
  return createMasterGrantAction(input);
};

export const changePortalPassword = async (_parent, input, ctx) => {
  await consumeAttempt("changePortalPassword", { contactId: input.contactId }, ctx);
  return changePortalPasswordAction(input, ctx?.user);
};

export const requestPortalPasswordReset = async (_parent, { email }, ctx) => {
  await consumeAttempt("requestPortalPasswordReset", { email }, ctx);
  return requestPortalPasswordResetAction({ email });
};

export const resetPortalPassword = async (_parent, { token, newPassword }, ctx) => {
  await consumeAttempt("resetPortalPassword", {}, ctx);
  return resetPortalPasswordAction({ token, newPassword });
};
