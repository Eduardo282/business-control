import * as serviceRepository from "../../repositories/service.repository.js";
import { buildServiceUseCases } from "./application/service.usecase.js";

const serviceUseCases = buildServiceUseCases({ serviceRepository });

export const {
  listAllServicesAction,
  updateContactProductDatesAction,
} = serviceUseCases;
