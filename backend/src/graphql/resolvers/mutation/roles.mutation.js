import { createRoleAction } from "../../../modules/users/userActions.js";
import { deleteRoleAction } from "../../../modules/users/userActions.js";

export const createRole = (_, { name, masterGrant }, ctx) => {
  return createRoleAction({ name }, { user: ctx?.user, masterGrant });
};

export const deleteRole = (_, { id, masterGrant }, ctx) => {
  return deleteRoleAction({ id }, { user: ctx?.user, masterGrant });
};
