import { gql } from "../utils/graphqlClient";
import { getMasterGrant } from "./auth.api";
import { adminAxiosClient } from "./adminAxiosClient";

export async function getRolesApi() {
  const query = `
    query {
      roles { id name }
    }
  `;

  const data = await gql(query, {}, adminAxiosClient);
  return data.roles;
}

export async function createRoleApi(name) {
  const query = `
    mutation CreateRole($name: String!, $masterGrant: String) {
      createRole(name: $name, masterGrant: $masterGrant) { id name }
    }
  `;

  const data = await gql(query, { name, masterGrant: getMasterGrant() }, adminAxiosClient);
  return data.createRole;
}

export async function deleteRoleApi(id) {
  const query = `
    mutation DeleteRole($id: ID!, $masterGrant: String) {
      deleteRole(id: $id, masterGrant: $masterGrant)
    }
  `;

  const data = await gql(query, { id, masterGrant: getMasterGrant() }, adminAxiosClient);
  return data.deleteRole;
}
