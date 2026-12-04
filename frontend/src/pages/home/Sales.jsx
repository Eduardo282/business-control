import SalesView from "./sales-list/SalesView";
import { useSalesListController } from "./sales-list/useSalesListController";

export default function Sales() {
  const controller = useSalesListController();

  return <SalesView controller={controller} />;
}
