import * as productRepository from "../../repositories/product.repository.js";
import { getConnection } from "./infrastructure/productConnection.js";
import { buildProductUseCases } from "./application/product.usecase.js";
import { buildProductCategoryUseCases } from "./application/productCategory.usecase.js";
import { buildProductQueryUseCases } from "./application/productQuery.usecase.js";

const productUseCases = buildProductUseCases({ getConnection, productRepository });
const productCategoryUseCases = buildProductCategoryUseCases({ productRepository });
const productQueryUseCases = buildProductQueryUseCases({ productRepository });

export const {
  createProductAction,
  updateProductAction,
  updateProductPriceAction,
  deleteProductAction,
  clearProductPriceHistoryAction,
} = productUseCases;

export const {
  listCategoriesAction,
  createCategoryAction,
  assignCategoryTypeAction,
  deleteCategoryAction,
} = productCategoryUseCases;

export const {
  listProductsAction,
  searchProductsAction,
  getProductAction,
} = productQueryUseCases;
